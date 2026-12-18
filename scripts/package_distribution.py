#!/usr/bin/env python3
"""Package the three store assets and a separately user-installed support bundle."""
import hashlib,json,shutil,zipfile,subprocess,tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
REPOSITORY='organic4597/obsidian-local-meeting'
BUNDLE_INSTALL_LOCATION='~/Library/Application Support/obsidian-local-meeting/runtime'
def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def bundle_manifest(version,archive,recipe,repository=REPOSITORY):
    archive=Path(archive)
    return {
        'schemaVersion':1,
        'id':'asr-diarization',
        'version':recipe['bundleVersion'],
        'pluginVersion':version,
        'recipeId':recipe['id'],
        'asset':{
            'name':archive.name,
            'size':archive.stat().st_size,
            'sha256':digest(archive),
            'url':f'https://github.com/{repository}/releases/download/{version}/{archive.name}',
        },
        'installLocation':BUNDLE_INSTALL_LOCATION,
        'models':{
            'asr':{key:recipe['models']['asr'][key] for key in ('repo','revision')},
            'diarization':{key:recipe['models']['community'][key] for key in ('repo','revision')},
        },
    }
def installer_image(stage,target):
    # Preserve the ZIP's layout, signatures and checksums. Finder only shows
    # the existing one-time installer. The meeting UI stays in Obsidian.
    with tempfile.TemporaryDirectory(prefix='lm-image-') as temp:
        root=Path(temp)/'payload'
        shutil.copytree(stage,root)
        for entry in root.iterdir():
            if entry.name!='Local Meeting Installer.app':
                subprocess.run(['/usr/bin/chflags','hidden',str(entry)],check=True)
        subprocess.run(['/usr/bin/hdiutil','create','-quiet','-ov','-format','UDZO',
                        '-fs','HFS+','-volname','Local Meeting Setup','-srcfolder',str(root),str(target)],check=True)
        subprocess.run(['/usr/bin/hdiutil','verify','-quiet',str(target)],check=True)

def package(output,images=False):
    version=json.loads((ROOT/'manifest.json').read_text())['version']
    output=Path(output);output.mkdir(parents=True,exist_ok=True)
    store=output/'community';store.mkdir(exist_ok=True)
    for name in ['main.js','manifest.json','styles.css']:shutil.copy2(ROOT/'dist'/name,store/name)
    stage=output/'companion'
    if stage.exists():shutil.rmtree(stage)
    support=stage/'support';support.mkdir(parents=True)
    native_release=ROOT/'dist'/'native'
    allowed_native={'calendar-bridge','calendar-bridge-en','Local Meeting Audio.app'}
    actual_native={item.name for item in native_release.iterdir()} if native_release.is_dir() else set()
    if actual_native!=allowed_native:
        raise RuntimeError('Unexpected native release files or missing helpers: '+', '.join(sorted(actual_native^allowed_native)))
    for name in ['worker','native','skills','third-party']:shutil.copytree(ROOT/'dist'/name,support/name,ignore=shutil.ignore_patterns('__pycache__','*.pyc','.DS_Store'))
    if (ROOT/'dist'/'support'/'locales').is_dir():shutil.copytree(ROOT/'dist'/'support'/'locales',support/'locales')
    if (ROOT/'dist'/'locales').is_dir():shutil.copytree(ROOT/'dist'/'locales',stage/'locales')
    shutil.copy2(ROOT/'LICENSE',support/'LICENSE')
    (support/'support-version.json').write_text(json.dumps({'version':version})+'\n')
    sums=''.join(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.relative_to(support).as_posix()+'\n' for p in sorted(support.rglob('*')) if p.is_file())
    (stage/'SUPPORT-SHA256SUMS.txt').write_text(sums)
    installer_dir=stage/'installer';shutil.copytree(ROOT/'installer',installer_dir,ignore=shutil.ignore_patterns('__pycache__','*.pyc','*.command'))
    # Build-time fetch is checksum pinned. No user Python/Node/compiler is required.
    import importlib.util
    spec=importlib.util.spec_from_file_location('fetch_uv',ROOT/'scripts/fetch_uv.py')
    fetcher=importlib.util.module_from_spec(spec);spec.loader.exec_module(fetcher)
    shutil.copy2(fetcher.fetch(),installer_dir/'uv')
    wheel_spec=importlib.util.spec_from_file_location('fetch_mlx_audio_wheel',ROOT/'scripts/fetch_mlx_audio_wheel.py')
    wheel_fetcher=importlib.util.module_from_spec(wheel_spec);wheel_spec.loader.exec_module(wheel_fetcher)
    wheels_dir=installer_dir/'wheels';wheels_dir.mkdir(exist_ok=True)
    wheel=wheel_fetcher.fetch();shutil.copy2(wheel,wheels_dir/wheel.name)
    script=stage/'Install Local Meeting Support.command';shutil.copy2(ROOT/'installer'/script.name,script);script.chmod(0o755)
    installer_app=ROOT/'dist'/'installer'/'Local Meeting Installer.app'
    if not installer_app.is_dir() or not (installer_app/'Contents'/'MacOS'/'LocalMeetingInstaller').is_file():
        raise RuntimeError('Local Meeting Installer.app must be built before packaging')
    shutil.copytree(installer_app,stage/'Local Meeting Installer.app')
    shutil.copy2(ROOT/'docs/INSTALL.ko.md',stage/'SETUP.ko.md')
    all_sums=''.join(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.relative_to(stage).as_posix()+'\n' for p in sorted(stage.rglob('*')) if p.is_file())
    (stage/'BUNDLE-SHA256SUMS.txt').write_text(all_sums)
    archive=output/f'local-meeting-support-{version}-macos-arm64.zip'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
        for p in sorted(stage.rglob('*')):
            if p.is_file():z.write(p,p.relative_to(stage))
    assert set(p.name for p in store.iterdir())=={'main.js','manifest.json','styles.css'}
    with zipfile.ZipFile(archive) as z:
        assert z.testzip() is None
        assert (z.getinfo(script.name).external_attr>>16)&0o111
        assert (z.getinfo('Local Meeting Installer.app/Contents/MacOS/LocalMeetingInstaller').external_attr>>16)&0o111
        assert not any(Path(n).suffix in ['.wav','.sqlite','.safetensors','.gguf','.map'] or Path(n).name in ['data.json','local-runtime.json','token'] for n in z.namelist())
    # Shared support files, separate checksums. No uv or wheels in the offline patch.
    patch=output/'update'
    if patch.exists():shutil.rmtree(patch)
    shutil.copytree(stage,patch,ignore=lambda folder,names:
                    {'uv','wheels'} if Path(folder)==installer_dir else set())
    (patch/script.name).rename(patch/'Update Local Meeting Support.command')
    (patch/'UPDATE-ONLY').write_text(version+'\n')
    (patch/'BUNDLE-SHA256SUMS.txt').write_text(''.join(
        digest(p)+'  '+p.relative_to(patch).as_posix()+'\n'
        for p in sorted(patch.rglob('*')) if p.is_file() and p.name!='BUNDLE-SHA256SUMS.txt'))
    update=output/f'local-meeting-update-{version}-macos-arm64.zip'
    with zipfile.ZipFile(update,'w',zipfile.ZIP_DEFLATED) as z:
        for p in sorted(patch.rglob('*')):
            if p.is_file():z.write(p,p.relative_to(patch))
    with zipfile.ZipFile(update) as z:
        assert z.testzip() is None
        assert z.getinfo('Update Local Meeting Support.command').external_attr>>16 & 0o111
        assert 'installer/uv' not in z.namelist() and not any(n.endswith('.whl') for n in z.namelist())
    recipe=json.loads((ROOT/'installer/recipe.json').read_text())
    manifest=bundle_manifest(version,archive,recipe)
    manifest['updateAsset']={'name':update.name,'size':update.stat().st_size,'sha256':digest(update),
                             'url':manifest['asset']['url'].removesuffix(archive.name)+update.name}
    extra=[]
    if images:
        for source,kind,zip_key in [(stage,'diskImage','asset'),(patch,'updateDiskImage','updateAsset')]:
            zipped=manifest[zip_key]
            image=output/Path(zipped['name']).with_suffix('.dmg')
            installer_image(source,image)
            manifest[kind]={'name':image.name,'size':image.stat().st_size,'sha256':digest(image),
                            'url':zipped['url'].removesuffix('.zip')+'.dmg'}
            extra.append(image)
    manifest_path=output/'asr-diarization-bundle.json'
    manifest_path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    files=[*sorted(store.iterdir()),archive,update,*extra,manifest_path]
    (output/'SHA256SUMS.txt').write_text(''.join(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.relative_to(output).as_posix()+'\n' for p in files))
    return {'version':version,'communityAssets':[p.name for p in sorted(store.iterdir())],'supportArchive':archive.name,'updateArchive':update.name,'bundleManifest':manifest_path.name,'modelWeightsBundled':False}
if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--images',action='store_true');args=parser.parse_args();print(json.dumps(package(args.output,args.images),indent=2))
