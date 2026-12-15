import {t as i18nT} from './i18n';
/** JSON trust boundary: objects retain unknown fields until a caller validates them. */
export function jsonObject(text:string):Record<string,unknown>{
 const value:unknown=JSON.parse(text);
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(i18nT('JSON 객체 형식이 올바르지 않습니다.'));
 return value as Record<string,unknown>;
}
export function isObject(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
export function errorText(error:unknown){return error instanceof Error?error.message:typeof error==='string'?error:i18nT('알 수 없는 오류');}
