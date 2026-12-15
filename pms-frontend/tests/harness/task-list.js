// 隔离流程验证入口：真实 TaskList.vue + 真实 store，HTTP 全部由 playwright 拦桩。
// 供 frontend/tests/taskListFlows.browser.mjs 使用，不参与正式构建。
import { createApp, h, reactive } from "vue";
import ElementPlus from "element-plus";
import "element-plus/dist/index.css";
import "../../src/style.css";
import TaskList from "../../src/components/TaskList.vue";
import { state } from "../../src/store";

const props = reactive({ tasks: [], types: [], contextKey: "" });

window.__taskList = {
  mount(config) {
    Object.assign(state, {
      me: { id: "user-1", name: "测试用户", role: "admin", permissions: [] },
      users: config.users || [],
      projects: config.projects || [],
      categories: { todo: "未开始", doing: "进行中", done: "已完成" },
      priorityModes: [{ id: "default", name: "默认", default_option: "medium", options: [], _version: 1 }],
    });
    Object.assign(props, config.props || {});
    return props.tasks.length;
  },
  set(patch) {
    Object.assign(props, patch);
  },
};

createApp({ setup: () => () => h(TaskList, { ...props }) }).use(ElementPlus).mount("#app");
