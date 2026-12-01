import { defineWeb } from "@kaneo/plugin-sdk/web";
import { GoalPanel } from "./web/goal-panel.js";
import { GoalsIcon } from "./web/goals-icon.js";
import { GoalsPage } from "./web/goals-page.js";
import { GoalsView } from "./web/goals-view.js";
import { translations } from "./web/translations.js";
import "./web.css";

export default defineWeb({
  pages: [{ id: "goals", title: "page.title", icon: GoalsIcon, component: GoalsPage }],
  projectViews: [{ id: "goals", title: "page.title", icon: GoalsIcon, component: GoalsView }],
  taskPanels: [{ id: "goal", title: "panel.title", component: GoalPanel }],
  translations,
});
