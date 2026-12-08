declare module 'electron' {
  export interface Shell {
    openExternal(url: string): Promise<void>;
    showItemInFolder(path: string): void;
  }
  export const shell: Shell;
}
