import DefaultTheme from "vitepress/theme";
import HomeLanding from "./components/HomeLanding.vue";
import Mermaid from "./components/Mermaid.vue";
import Layout from "./Layout.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.component("HomeLanding", HomeLanding);
    app.component("Mermaid", Mermaid);
  }
};
