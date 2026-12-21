/** Chunked text diff for the fixed preview panel: only changed tail chunks touch the DOM. */
export function previewChunks(previous:string,next:string,size=512){
 if(previous===next)return {from:Math.ceil(next.length/size),chunks:[] as string[]};
 let common=0;const limit=Math.min(previous.length,next.length);
 while(common<limit&&previous.charCodeAt(common)===next.charCodeAt(common))common++;
 const from=Math.floor(common/size),chunks:string[]=[];
 for(let i=from;i*size<next.length;i++)chunks.push(next.slice(i*size,(i+1)*size));
 return {from,chunks};
}
