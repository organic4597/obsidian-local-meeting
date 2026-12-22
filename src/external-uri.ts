/** External URI actions are deliberately limited to navigation and display controls. */
export interface ExternalUriActions {
  time():Promise<void>|void;
  minimize():Promise<void>|void;
  calendar():Promise<void>|void;
  ai():Promise<void>|void;
  dictionary():Promise<void>|void;
  review():Promise<void>|void;
  controls():Promise<void>|void;
}

/**
 * Run a non-destructive Obsidian URI action. Recording, recovery, and test-audio
 * commands are intentionally not reachable from outside the plugin.
 */
export async function handleExternalUri(params:Record<string,string>,actions:ExternalUriActions):Promise<boolean>{
  switch(params.op){
    case 'time':await actions.time();return true;
    case 'minimize':await actions.minimize();return true;
    case 'calendar':await actions.calendar();return true;
    case 'ai':await actions.ai();return true;
    case 'dictionary':await actions.dictionary();return true;
    case 'review':await actions.review();return true;
    case 'controls':await actions.controls();return true;
    default:return false;
  }
}