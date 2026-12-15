// One menu definition drives navigation and route authorization.
interface BackendMenu {permission:string;name:string;permissions?:readonly string[]}
export const backendMenus:BackendMenu[]=[
  {permission:'roles',name:'系统角色'}, {permission:'users',name:'用户管理'},
  {permission:'attributes',name:'属性管理',permissions:['attributes','datasources']},
  {permission:'types',name:'任务管理'}, {permission:'project-management',name:'项目管理'}, {permission:'labels',name:'标签方案'},
  {permission:'templates',name:'模板管理'}, {permission:'approvals',name:'审批中心'},
  {permission:'delivery',name:'通知发送记录'}, {permission:'projectroles',name:'项目角色'},
  {permission:'priority-modes',name:'优先级模式'}, {permission:'project-trash',name:'项目回收站'},
  {permission:'attachments',name:'附件管理'}, {permission:'settings',name:'系统设置'},
];
export function backendPermissions(path:string):readonly string[]{const menu=backendMenus.find(menu=>menu.permission===path.split('/')[2]);return menu?(menu.permissions||[menu.permission]):[];}
export function attributeManagementTab(requested:unknown,allowed:(permission:string)=>boolean):'library'|'datasources'|undefined{
  const tab=requested==='datasources'?'datasources':'library';
  if(allowed(tab==='library'?'attributes':'datasources'))return tab;
  return allowed('attributes')?'library':allowed('datasources')?'datasources':undefined;
}
