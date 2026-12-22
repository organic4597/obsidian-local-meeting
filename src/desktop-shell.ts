import {shell} from 'electron';

export interface DesktopShell {openPath(path:string):Promise<string>;openExternal(url:string):Promise<void>;showItemInFolder(path:string):void;trashItem(path:string):Promise<void>;}
export function desktopShell():DesktopShell {return shell;}
