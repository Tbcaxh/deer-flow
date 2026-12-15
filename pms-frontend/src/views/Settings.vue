<script setup lang="ts">
import OpenPlatformSettings from "../components/OpenPlatformSettings.vue";
import AISettings from "../components/AISettings.vue";
import WorkCalendarPreview from "../components/WorkCalendarPreview.vue";
import AvatarUpload from '../components/AvatarUpload.vue';
import { ref, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import DingIntegrationSettings from "../components/DingIntegrationSettings.vue";
import { deliveryStatusNames } from "../utils/labels";
import ThemePicker from "../components/ThemePicker.vue";
import { ElMessageBox } from "element-plus";
import { api, run } from "../api";
import { state, formatDate,refresh } from "../store";
import type { Settings, Outbox } from "../types";
const route = useRoute(),
  router = useRouter(),
  settings = ref<Settings>(),
  outbox = ref<Outbox[]>([]),
  intervals = ref(""),
  holidays = ref(""),
  workdays = ref(""),
  categories = ref<{ key: string; name: string }[]>([]),
  passwordOpen = ref(false),
  oldPassword = ref(""),
  newPassword = ref("");
async function load() {
  await run(async () => {
    if (["/preferences", "/account"].includes(route.path)) return;
    settings.value = await api<Settings>("/settings");
    intervals.value = settings.value.calendar.intervals
      .map((x) => x.join("-"))
      .join("\n");
    holidays.value = settings.value.calendar.holidays.join("\n");
    workdays.value = settings.value.calendar.workdays.join("\n");
    categories.value = Object.entries(settings.value.state_categories).map(
      ([key, name]) => ({ key, name }),
    );
  });
}
onMounted(load);
watch(() => route.path, load);
const lines = (s: string) =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
async function save() {
  await run(async () => {
    const s = settings.value!;
    s.calendar.intervals = lines(intervals.value).map((x) => x.split("-"));
    s.calendar.holidays = lines(holidays.value);
    s.calendar.workdays = lines(workdays.value);
    await api("/settings", "PATCH", {
      login_policy: s.login_policy,
      sync_minutes: s.sync_minutes,
      calendar: s.calendar,
      state_categories: Object.fromEntries(
        categories.value.map((c) => [c.key, c.name]),
      ),
    });
    state.categories = Object.fromEntries(
      categories.value.map((c) => [c.key, c.name]),
    );
    await load();
  }, "系统配置已保存");
}
function avatarUpdated(url:string){if(state.me)state.me.avatar_url=url}
const syncBusy=ref(false);
async function sync(force=false) {
  if(syncBusy.value)return;
  syncBusy.value=true;
  try{await run(async () => {
    await api("/ding/sync", "POST", force ? {force:true} : {});
    await refresh();await load();
  }, force ? "已强制完成通讯录同步" : "通讯录及头像同步完成");}finally{syncBusy.value=false;}
}
async function forceSync() {
  try {
    await ElMessageBox.confirm(
      "强制同步会跳过 60% 熔断保护，按本次钉钉返回结果写入，包括停用本次未返回的用户。确认继续吗？",
      "强制同步",
      {type:"warning", confirmButtonText:"强制同步", cancelButtonText:"取消"},
    );
  } catch { return; }
  await sync(true);
}
const holidayBusy = ref(false);
async function syncHolidays() {
  holidayBusy.value = true;
  await run(async () => {
    await api("/calendar/sync", "POST", {});
    await load();
  }, "节假日同步已检查");
  holidayBusy.value = false;
}
async function holidayAutomation(value: boolean) {
  await run(async () => {
    await api("/calendar/automation", "PATCH", { enabled: value });
    await load();
  }, "自动刷新设置已保存");
}
async function password() {
  await run(async () => {
    await api("/me", "PATCH", {
      old_password: oldPassword.value,
      password: newPassword.value,
    });
    passwordOpen.value = false;
    state.me = null;
    await router.replace("/login");
  }, "密码已修改，请重新登录");
}
</script>
<template>
  <div class="heading">
    <div>
      <h1>
        {{
          ["/preferences", "/account"].includes(route.path)
            ? route.path === "/account"
              ? "账号设置"
              : "个人偏好"
            : "系统设置"
        }}
      </h1>
      <span class="muted">{{
        ["/preferences", "/account"].includes(route.path)
          ? route.path === "/account" ? "账号资料与安全。" : "主题和颜色。"
          : "工作日历、钉钉组织集成与 AI 配置。"
      }}</span>
    </div>
    <el-button
      v-if="settings && !['/preferences', '/account'].includes(route.path)"
      type="primary"
      @click="save"
      >保存系统配置</el-button
    >
  </div>
  <template v-if="['/preferences', '/account'].includes(route.path)"
    ><div v-if="route.path === '/preferences'" class="panel">
      <div class="section-head"><div><h3>外观设置</h3><p class="hint">主题和颜色选择后立即生效，无需保存。</p></div><el-tag type="success">即时生效</el-tag></div><div class="row"><ThemePicker /></div>
    </div>
    <div v-if="route.path === '/account'" class="panel">
      <h3>账号资料</h3><AvatarUpload v-if="state.me" :user="state.me" @updated="avatarUpdated"/>
      <p>姓名：{{ state.me?.name }}</p>
      <p>账号：{{ state.me?.username }}</p>
      <p>部门：{{ state.me?.department_name || "未设置" }}</p>
      <h3>账号安全</h3>
      <el-button @click="passwordOpen = true">修改密码</el-button>
    </div><OpenPlatformSettings v-if="route.path==='/account'"/></template
  ><template v-else-if="settings"
    ><div class="split system-settings-grid">
      <div class="panel">
        <div class="section-head">
          <h3>工作日历</h3>
          <el-button :loading="holidayBusy" @click="syncHolidays"
            >同步法定节假日</el-button
          >
        </div>
        <div class="holiday-status">
          <el-switch
            :model-value="!!settings.holiday_sync?.enabled"
            active-text="每天 03:15 自动刷新"
            @update:model-value="(value) => holidayAutomation(!!value)"
          />
          <p class="hint">
            最近同步：{{ formatDate(settings.holiday_sync?.last_success) }} ·
            下次检查：{{ formatDate(settings.holiday_sync?.next_refresh) }}
          </p>
          <p v-if="settings.holiday_sync?.last_error" class="hint">
            {{ settings.holiday_sync.last_error }}
          </p>
          <p v-if="settings.holiday_sync?.pending_years?.length" class="hint">
            {{
              settings.holiday_sync.pending_years.join("、")
            }}
            年安排暂未公布，后续自动检查。
          </p>
          <p class="hint">
            已同步
            {{ settings.calendar.official_holidays?.length || 0 }} 个放假日、{{
              settings.calendar.official_workdays?.length || 0
            }}
            个调休工作日。下方自定义日期保存后优先。
          </p>
<WorkCalendarPreview :calendar="settings.calendar" :holidays="lines(holidays)" :workdays="lines(workdays)"/>
          <el-collapse
            ><el-collapse-item title="查看已同步日期" name="days"
              ><p>
                放假日：{{
                  settings.calendar.official_holidays?.join("、") || "暂无"
                }}
              </p>
              <p>
                调休工作日：{{
                  settings.calendar.official_workdays?.join("、") || "暂无"
                }}
              </p></el-collapse-item
            ></el-collapse
          >
        </div>
        <el-form label-position="top"
          ><el-form-item label="每周工作日"
            ><el-checkbox-group v-model="settings.calendar.weekdays"
              ><el-checkbox
                v-for="(day, i) in ['一', '二', '三', '四', '五', '六', '日']"
                :key="i"
                :value="i"
                >周{{ day }}</el-checkbox
              ></el-checkbox-group
            ></el-form-item
          ><el-form-item label="每天工作时段（每行如 09:00-12:00）" required
            ><el-input
              v-model="intervals"
              type="textarea"
              :rows="3" /></el-form-item
          ><el-form-item label="自定义休息日（每行一个 YYYY-MM-DD）"
            ><el-input v-model="holidays" type="textarea" /></el-form-item
          ><el-form-item label="自定义工作日（每行一个 YYYY-MM-DD）"
            ><el-input v-model="workdays" type="textarea" /></el-form-item
        ></el-form>
        <p class="hint">按每日工作时段累加工期；保存后重算未完成的依赖任务。</p>
      </div>
      <div class="panel">
        <h3>钉钉组织集成</h3>
        <DingIntegrationSettings @configured="settings.ding_configured = $event" />
        <el-tag :type="settings.ding_configured ? 'success' : 'warning'">{{
          settings.ding_configured ? "已配置凭证" : "等待配置专用应用凭证"
        }}</el-tag>
        <p class="hint">
          最近同步：{{ formatDate(String(settings.integration.last_sync || ""))
          }}<br />同步用户：{{ settings.integration.users ?? "—" }} · 本次停用：{{
            settings.integration.disabled ?? "—"
          }} · 本次恢复：{{
            settings.integration.restored ?? "—"
          }}<br />{{ settings.integration.last_error }}
        </p>
        <el-form label-position="top"
          ><el-form-item label="同步用户登录策略" required
            ><el-select v-model="settings.login_policy"
              ><el-option label="所有同步用户可登录" value="all" /><el-option
                label="仅指定用户可登录"
                value="selected" /></el-select></el-form-item
          ><el-form-item label="同步间隔（分钟）" required
            ><el-input-number
              v-model="settings.sync_minutes"
              :min="5"
              :max="1440" /></el-form-item></el-form
        ><el-button :loading="syncBusy" @click="sync()">立即同步</el-button
        ><el-button :loading="syncBusy" plain type="warning" @click="forceSync">强制同步</el-button>
        <p class="hint">
          同步到的用户数或部门数低于上次成功同步的 60% 时会熔断，本次全部变更都不会写入，避免授权范围意外缩小导致误停用。确认范围无误时可点旁边的“强制同步”按钮（需二次确认）。
        </p>

        <el-divider />
        <h3>任务状态类型</h3>
        <div class="row"><el-tag>未开始</el-tag><el-tag type="warning">进行中</el-tag><el-tag type="success">已完成</el-tag></div><p class="hint">固定三种状态类型。具体状态名称、颜色和流转规则在任务类型中维护。</p>
      </div>
      <AISettings class="ai-settings-panel"/>
    </div>
</template
  ><el-dialog v-model="passwordOpen" title="修改密码" width="500"
    ><el-form label-position="top"
      ><el-form-item label="原密码" required
        ><el-input v-model="oldPassword" type="password" /></el-form-item
      ><el-form-item label="新密码（至少10位）" required
        ><el-input
          v-model="newPassword"
          type="password"
          show-password /></el-form-item></el-form
    ><template #footer
      ><el-button @click="passwordOpen = false">取消</el-button
      ><el-button type="primary" @click="password"
        >修改密码</el-button
      ></template
    ></el-dialog
  >
</template>

<style scoped>
.system-settings-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}
.system-settings-grid>.panel{margin:0;min-width:0}
.system-settings-grid>.ai-settings-panel{grid-column:1/-1}
.system-settings-grid :deep(.el-form-item__label){line-height:20px}
.system-settings-grid .row{flex-wrap:wrap}
@media(max-width:1100px){.system-settings-grid{grid-template-columns:minmax(0,1fr)}}
</style>
