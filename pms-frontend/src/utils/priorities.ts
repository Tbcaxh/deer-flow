export const defaultPriorityColors:Record<string,string>={lowest:'#909399',low:'#73c86b',normal:'#409eff',high:'#e6a23c',urgent:'#f56c6c'};

export function priorityRank(value:unknown,options:{id:string;name:string}[]){
  const index=options.findIndex(option=>String(option.id)===String(value));
  if(index<0)return -1;
  return ({最低:0,较低:1,普通:2,较高:3,最高:4} as Record<string,number>)[options[index]!.name]??index/Math.max(1,options.length-1)*4;
}
