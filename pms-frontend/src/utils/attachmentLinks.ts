export function attachmentViewPath(id:string){return '/api/attachments/'+encodeURIComponent(id)+'/view';}
/** Historical download links render as viewer links; external URLs are never rewritten. */
export function attachmentViewerLink(href:string,origin=typeof window==='undefined'?'http://localhost':window.location.origin):string|undefined {
  try{const url=new URL(href,origin);if(url.origin!==origin)return;const match=/^\/api\/attachments\/([a-f0-9]{32})\/(download|preview|view)$/.exec(url.pathname);return match?attachmentViewPath(match[1]):undefined;}catch{return;}
}
