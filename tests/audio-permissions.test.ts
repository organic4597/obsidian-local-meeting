import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  blockingPermissions,
  mergeAudioPermissions,
  missingPermissions,
  normalizeAudioPermissions,
  permissionSettingsLabel,
  permissionSettingsURL,
  permissionWarningText,
} from '../src/audio-permissions';

test('normalizes and merges permission flags from helper JSON',()=>{
  assert.equal(normalizeAudioPermissions(null),null);
  assert.deepEqual(normalizeAudioPermissions({screenCaptureAllowed:true,audioCaptureAllowed:false,microphoneAllowed:true}),{
    screenCaptureAllowed:true,
    audioCaptureAllowed:false,
    microphoneAllowed:true,
  });
  assert.equal(normalizeAudioPermissions({audioCaptureAllowed:null}),null);
  assert.deepEqual(
    mergeAudioPermissions({screenCaptureAllowed:false,audioCaptureAllowed:false,microphoneAllowed:null},{screenCaptureAllowed:true,audioCaptureAllowed:null,microphoneAllowed:true}),
    {screenCaptureAllowed:true,audioCaptureAllowed:false,microphoneAllowed:true},
  );
});

test('distinguishes required recording permissions from optional screen preview permission',()=>{
  const permissions={screenCaptureAllowed:false,audioCaptureAllowed:false,microphoneAllowed:false};
  assert.deepEqual(missingPermissions('microphone',permissions),[]);
  assert.deepEqual(blockingPermissions('microphone',permissions),[]);
  assert.deepEqual(missingPermissions('system',permissions),['systemAudio','microphone']);
  assert.deepEqual(blockingPermissions('system',permissions),['systemAudio','microphone']);
  assert.deepEqual(missingPermissions('app',permissions),['systemAudio','microphone','screen']);
  assert.deepEqual(blockingPermissions('app',permissions),['systemAudio','microphone']);
  assert.deepEqual(missingPermissions('app',{screenCaptureAllowed:false,audioCaptureAllowed:true,microphoneAllowed:true}),['screen']);
  assert.deepEqual(blockingPermissions('app',{screenCaptureAllowed:false,audioCaptureAllowed:true,microphoneAllowed:true}),[]);
  // Screen & System Audio Recording permission also authorizes system audio capture.
  assert.deepEqual(missingPermissions('app',{screenCaptureAllowed:true,audioCaptureAllowed:false,microphoneAllowed:true}),[]);
  assert.deepEqual(blockingPermissions('system',{screenCaptureAllowed:true,audioCaptureAllowed:false,microphoneAllowed:true}),[]);
  assert.deepEqual(missingPermissions('system',null),[]);
});

test('permission shortcuts point to the matching privacy pane',()=>{
  assert.equal(permissionSettingsURL('systemAudio'),'x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture');
  assert.equal(permissionSettingsURL('microphone'),'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  assert.equal(permissionSettingsURL('screen'),'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  assert.match(permissionSettingsLabel('systemAudio'),/.+/);
  const text=permissionWarningText(['systemAudio','microphone']);
  assert.match(text,/System Audio|시스템 오디오|Missing permissions|필요한 권한/);
});
