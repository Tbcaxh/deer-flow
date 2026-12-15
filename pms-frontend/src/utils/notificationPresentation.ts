import type {Notice} from '../types';

// Use the recorded event, never a task's current status or last edit timestamp.
export function notificationEventLabel(notice:Pick<Notice,'type'|'title'|'task_id'>):string{
  if(notice.type==='task.comment')return /」有新回复(?:，提及：.*)?$/.test(notice.title)?'任务回复':'任务评论';
  const labels:Record<string,string>={
    'task.comment.deleted':'评论删除','task.created':'任务创建','task.deleted':'任务删除',
    'task.shared':'任务分享','task.attachment':'附件变更','task.status':'状态更新',
    'task.fields':'属性更新','task.owner':'负责人更新','task.participants':'参与人更新',
  };
  return labels[notice.type] || (notice.task_id?'任务动态':'项目动态');
}
