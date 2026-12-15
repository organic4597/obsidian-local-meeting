import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
export type AudioCaptureMode='microphone'|'system'|'app';

export type SilenceStatus='ok'|'silent'|'recovered';

export class SilenceMonitor {
  private heardAudio=false;
  private warned=false;

  constructor(private audioMode:AudioCaptureMode='microphone',private thresholdSeconds=3){}

  get isSilentWarningActive(){return this.warned;}

  observe(diagnostics:Record<string,unknown>):SilenceStatus{
    const samples=Number(diagnostics.samples);
    const sampleRate=Number(diagnostics.sampleRate??16000);
    const rmsDbfs=Number(diagnostics.rmsDbfs);
    const peakDbfs=Number(diagnostics.peakDbfs);
    if(!Number.isFinite(samples)||!Number.isFinite(sampleRate)||sampleRate<=0||!Number.isFinite(rmsDbfs))return 'ok';
    const audible=rmsDbfs>-65||(Number.isFinite(peakDbfs)&&peakDbfs>-55);
    if(audible){
      this.heardAudio=true;
      if(this.warned){
        this.warned=false;
        return 'recovered';
      }
      return 'ok';
    }
    const effectivelySilent=rmsDbfs<=-90&&(!Number.isFinite(peakDbfs)||peakDbfs<=-80);
    if(!this.heardAudio&&!this.warned&&effectivelySilent&&samples>=sampleRate*this.thresholdSeconds){
      this.warned=true;
      return 'silent';
    }
    return 'ok';
  }

  warningMessage():string{
    const permission=this.audioMode==='microphone'
      ?i18nT('마이크 권한과 입력 장치 음소거 상태')
      :i18nT('마이크·시스템 오디오 기록 권한과 입력 장치 음소거 상태');
    return i18nTf`녹음 시작 후 ${this.thresholdSeconds}초간 소리 입력이 감지되지 않습니다. macOS 시스템 설정 → 개인정보 보호 및 보안에서 ${permission}를 확인해 주세요.`;
  }
}
