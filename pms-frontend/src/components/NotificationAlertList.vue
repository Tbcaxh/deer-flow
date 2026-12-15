<script setup lang="ts">
import {notificationEventLabel} from '../utils/notificationPresentation';
import {formatDate} from '../store';
import type {NotificationAlertItem} from '../utils/notificationAlerts';
defineProps<{items:NotificationAlertItem[]}>();
</script>
<template>
  <div v-if="items.length" class="pms-notification-alert-list" role="log" aria-label="新通知" aria-live="polite" aria-relevant="additions">
    <article v-for="item in items" :key="item.id" class="pms-notification-alert" :data-notice-id="item.id">
      <button type="button" class="pms-notification-alert-main" @click="item.open">
        <span class="pms-notification-alert-title">新通知</span>
        <span class="pms-notification-alert-content">{{item.title}}</span>
        <span class="pms-notification-alert-meta"><span>{{notificationEventLabel(item.notice)}}</span><span v-if="item.notice.actor_name">操作人：{{item.notice.actor_name}}</span><time v-if="item.notice.created_at" :datetime="item.notice.created_at">操作时间：{{formatDate(item.notice.created_at)}}</time></span>
      </button>
      <button type="button" class="pms-notification-alert-close" :aria-label="'关闭通知：'+item.title" @click="item.dismiss">×</button>
    </article>
  </div>
</template>
