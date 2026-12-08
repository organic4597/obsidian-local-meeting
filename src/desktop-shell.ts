interface DesktopShell {openExternal(url:string):Promise<void>;showItemInFolder(path:string):void;}
export function desktopShell():DesktopShell {return (require('electron') as {shell:DesktopShell}).shell;}
