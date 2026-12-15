export const palette=['#5B8FF9','#36B5C5','#40BFA0','#73C86B','#A6BD48','#E8B34A','#F29B58','#EC746C','#E582AB','#AD85E8','#7C89DC','#8194AB'];
export const legacyColors:Record<string,string>={blue:'#5B8FF9',green:'#40BFA0',pink:'#E582AB',orange:'#F29B58',purple:'#AD85E8'};
export const colorValue=(value?:string)=>legacyColors[value||'blue']||value||palette[0];
