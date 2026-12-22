declare module 'electron' {
  export interface Shell {
    openPath(path:string):Promise<string>;
    openExternal(url: string): Promise<void>;
    showItemInFolder(path: string): void;
    trashItem(path: string): Promise<void>;
  }
  export const shell: Shell;
}
