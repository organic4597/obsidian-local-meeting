import {isObject} from './json-value';
import {t} from './i18n';

export type AudioPermissionKey='systemAudio'|'microphone'|'screen';
export type AudioMode='microphone'|'system'|'app';
export interface AudioPermissions {
  screenCaptureAllowed:boolean|null;
  audioCaptureAllowed:boolean|null;
  microphoneAllowed:boolean|null;
}

const SETTINGS_PREFIX='x-apple.systempreferences:com.apple.preference.security?';

function flag(value:Record<string,unknown>,key:string):boolean|null{
  return typeof value[key]==='boolean'?value[key]:null;
}

export function normalizeAudioPermissions(value:unknown):AudioPermissions|null{
  if(!isObject(value))return null;
  const permissions:AudioPermissions={
    screenCaptureAllowed:flag(value,'screenCaptureAllowed'),
    audioCaptureAllowed:flag(value,'audioCaptureAllowed'),
    microphoneAllowed:flag(value,'microphoneAllowed'),
  };
  return permissions.screenCaptureAllowed===null&&permissions.audioCaptureAllowed===null&&permissions.microphoneAllowed===null?null:permissions;
}

export function mergeAudioPermissions(base:AudioPermissions|null,next:AudioPermissions|null):AudioPermissions|null{
  if(!next)return base;
  if(!base)return next;
  return {
    screenCaptureAllowed:next.screenCaptureAllowed??base.screenCaptureAllowed,
    audioCaptureAllowed:next.audioCaptureAllowed??base.audioCaptureAllowed,
    microphoneAllowed:next.microphoneAllowed??base.microphoneAllowed,
  };
}

export function relevantPermissions(mode:AudioMode):{required:AudioPermissionKey[];optional:AudioPermissionKey[]}{
  // Microphone-only capture runs in the Python worker; the native helper's
  // permissions are required only for system/app capture.
  return mode==='microphone'
    ?{required:[],optional:[]}
    :{required:['systemAudio','microphone'],optional:mode==='app'?['screen']:[]};
}

export function permissionAllowed(permissions:AudioPermissions|null,key:AudioPermissionKey):boolean|null{
  if(!permissions)return null;
  if(key==='systemAudio'){
    // macOS "Screen & System Audio Recording" permission also grants system audio.
    if(permissions.audioCaptureAllowed===true||permissions.screenCaptureAllowed===true)return true;
    if(permissions.audioCaptureAllowed===false||permissions.screenCaptureAllowed===false)return false;
    return null;
  }
  if(key==='microphone')return permissions.microphoneAllowed;
  return permissions.screenCaptureAllowed;
}

export function missingPermissions(mode:AudioMode,permissions:AudioPermissions|null):AudioPermissionKey[]{
  if(!permissions)return [];
  const {required,optional}=relevantPermissions(mode);
  return [...required,...optional].filter(key=>permissionAllowed(permissions,key)===false);
}

export function blockingPermissions(mode:AudioMode,permissions:AudioPermissions|null):AudioPermissionKey[]{
  if(!permissions)return [];
  return relevantPermissions(mode).required.filter(key=>permissionAllowed(permissions,key)===false);
}

export function permissionKeyLabel(key:AudioPermissionKey):string{
  return key==='systemAudio'?t('시스템 오디오 녹음'):key==='microphone'?t('마이크'):t('화면 기록');
}

export function permissionSettingsLabel(key:AudioPermissionKey):string{
  return key==='systemAudio'
    ?t('시스템 오디오 녹음 권한 설정')
    :key==='microphone'
      ?t('마이크 권한 설정')
      :t('화면 기록 권한 설정');
}

export function permissionSettingsURL(key:AudioPermissionKey):string{
  return SETTINGS_PREFIX+(
    key==='systemAudio'?'Privacy_AudioCapture':key==='microphone'?'Privacy_Microphone':'Privacy_ScreenCapture'
  );
}

export function permissionWarningText(keys:readonly AudioPermissionKey[]):string{
  return t('필요한 권한이 없습니다: {permissions}. 시스템 설정에서 Local Meeting Audio 또는 Obsidian을 허용한 뒤 다시 확인하세요. 변경이 바로 적용되지 않으면 Obsidian을 완전히 종료했다가 다시 실행하세요.',{
    permissions:keys.map(permissionKeyLabel).join(' · '),
  });
}

export function screenPermissionWarningText():string{
  return t('화면 기록 권한이 없으면 창 제목과 미리보기가 표시되지 않습니다.');
}
