import { takeDingTask, taskLoginTarget } from "./utils/taskLoginTarget";
import {backendPermissions} from "./backend";
import { createRouter, createWebHashHistory } from "vue-router";
const TypeDesigner = () => import("./views/TypeDesigner.vue");
const Login = () => import("./views/Login.vue");
const Home = () => import("./views/Home.vue");
const Project = () => import("./views/Project.vue");
const Catalog = () => import("./views/Catalog.vue");
const Settings = () => import("./views/Settings.vue");
import { ensureBootstrapped, hasBackend, canManage } from "./store";
// A fixed OAuth return marker bypasses HTML cached before no-cache was enabled.
const loginReturn = new URL(window.location.href);
if (loginReturn.searchParams.get("ding_login") === "1") {
  loginReturn.searchParams.delete("ding_login");
  const taskTarget = takeDingTask();
  if (loginReturn.hash === "#/home" && taskTarget) loginReturn.hash = taskTarget;
  window.history.replaceState(window.history.state, "", loginReturn.pathname + loginReturn.search + loginReturn.hash);
}
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/login", component: Login },
    { path: "/", redirect: "/home" },
    { path: "/home", component: Home },
    { path: "/projects", component: Home },
    { path: "/ai", component: () => import("./views/AIAssistant.vue") },
    { path: "/analytics", component: () => import("./views/Analytics.vue") },
    { path: "/aspice", component: () => import("./views/Aspice.vue") },
    { path: "/project-sets", component: () => import("./views/ProjectSets.vue") },
    { path: "/project/:id", component: Project },
    { path: "/type-designer/:id", component: TypeDesigner },
    { path: "/mytasks", component: Home },
    { path: "/settings", redirect: "/admin/settings" },
    { path: "/admin", redirect: "/admin/users" },
    {path:"/admin/priority-modes",component:()=>import("./views/PriorityModes.vue"),meta:{admin:true}},
    { path:"/admin/attachments",component:()=>import("./views/AttachmentManagement.vue"),meta:{admin:true} },
    { path:"/admin/project-management",component:()=>import("./views/AdminProjects.vue"),meta:{admin:true} },
    { path:"/admin/project-trash",component:()=>import("./views/ProjectTrash.vue"),meta:{admin:true} },
    { path: "/admin/settings", component: Settings, meta: { admin: true } },
    { path: "/admin/datasources", redirect: to=>({path:"/admin/attributes",query:{...to.query,tab:"datasources"},hash:to.hash}) },
    {
      path: "/admin/:section(users|types|attributes|labels|delivery|roles|projectroles|templates|approvals)",
      component: Catalog,
      meta: { admin: true },
    },
    { path: "/users", redirect: "/admin/users" },
    { path: "/types", redirect: "/admin/types" },
    { path: "/preferences", component: Settings },
    { path: "/account", component: Settings },
    { path: "/:section", component: Catalog },
  ],
});

router.beforeEach(async (to) => {
  if (to.path === "/login") {
    // A bookmarked login URL/new tab may still have a valid HttpOnly session.
    // Verify it with the server instead of treating this route as logged out.
    if (to.query.ding_error) return true;
    try {
      await ensureBootstrapped();
      return { ...router.resolve(taskLoginTarget(to.query.next) ?? "/home"), replace: true };
    } catch {
      return true;
    }
  }
  try {
    await ensureBootstrapped();
    if (to.meta.admin) {
      if (!hasBackend()) return "/home";
      if(!backendPermissions(to.path).some(canManage))return "/home";
    }
  } catch {
    const next = taskLoginTarget(to.fullPath);
    return { path: "/login", query: next ? { next } : {}, replace: true };
  }
});
export default router;
