import type {BundleAsset,BundleStatus} from './asr-bundle';

export const PRIVACY_SETTINGS='x-apple.systempreferences:com.apple.preference.security?Privacy_Security';

export function showInstall(state:BundleStatus['state'],busy:boolean){
  return !busy&&state==='missing';
}

// Never interpolate a free-form asset name, URL or script from remote metadata.
export function verifiedZipCommand(asset:BundleAsset,update:boolean):string|null{
  const match=/^local-meeting-(support|update)-(\d+\.\d+\.\d+)-macos-arm64\.zip$/.exec(asset.name);
  if(!match||match[1]!== (update?'update':'support')||!/^[0-9a-f]{64}$/.test(asset.sha256))return null;
  if(asset.url!=='https://github.com/organic4597/obsidian-local-meeting/releases/download/'+match[2]+'/'+asset.name)return null;
  const script=update?'Update Local Meeting Support.command':'Install Local Meeting Support.command';
  return [
    '(',
    '  set -eu',
    '  work=$(/usr/bin/mktemp -d /tmp/local-meeting.XXXXXXXX)',
    '  trap \'/bin/rm -rf "$work"\' EXIT',
    '  /bin/cp "$HOME/Downloads/'+asset.name+'" "$work/bundle.zip"',
    '  cd "$work"',
    '  echo "'+asset.sha256+'  bundle.zip" | /usr/bin/shasum -a 256 -c -',
    '  /usr/bin/ditto -x -k bundle.zip extracted',
    '  /bin/bash "extracted/'+script+'"',
    ')',
  ].join('\n');
}
