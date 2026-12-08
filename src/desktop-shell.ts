import {shell} from 'electron';

export interface DesktopShell {openExternal(url:string):Promise<void>;showItemInFolder(path:string):void;}
export function desktopShell():DesktopShell {return shell;}
