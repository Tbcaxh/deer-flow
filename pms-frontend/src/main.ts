import { createApp } from "vue";
import ElementPlus from "element-plus";
import zhCn from "element-plus/es/locale/lang/zh-cn";
import "element-plus/dist/index.css";
import "element-plus/theme-chalk/dark/css-vars.css";
import "./theme.css";
import "./theme";
import "./style.css";
import App from "./App.vue";
import router from "./router";
import { setUnauthorizedHandler } from "./api";
import { resetSession } from "./store";
setUnauthorizedHandler(() => {
  resetSession();
  void router.replace("/login");
});
const app = createApp(App).use(router).use(ElementPlus, { locale: zhCn });
void router.isReady().then(() => app.mount("#app"));
