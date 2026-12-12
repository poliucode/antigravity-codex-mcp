import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import "./theme.css";
import "../src/session.css";
import "../src/monitor.css";
import "../src/controls.css";
createApp(App).use(createPinia()).mount("#app");
