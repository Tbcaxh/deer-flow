const day = 86400000;
const pixelsPerDay:Record<string,number>={day:44,week:20,month:7,quarter:2.4,year:0.9};

// One reference width drives both the rendered axis and the displayed ratio.
// A fitted timeline reports the ratio it actually uses instead of a nominal 1x.
export function timelineZoomGeometry(span:number,scale:string,available:number,infoWidth:number,fit:boolean,requestedZoom:number){
  const baseWidth=Math.max(400,Math.max(day,span)/day*(pixelsPerDay[scale]||20));
  const zoom=Number.isFinite(requestedZoom)&&requestedZoom>0?requestedZoom:1;
  const axisWidth=fit?Math.max(1,available-infoWidth):baseWidth*zoom;
  return {baseWidth,axisWidth,zoom:axisWidth/baseWidth};
}
export function timelineZoomLabel(zoom:number){
  return `${Number((zoom*100).toFixed(2))}%`;
}
