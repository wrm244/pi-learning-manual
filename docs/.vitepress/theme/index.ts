import DefaultTheme from "vitepress/theme";
import HomeLanding from "./components/HomeLanding.vue";
import Mermaid from "./components/Mermaid.vue";
import Layout from "./Layout.vue";
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/400-italic.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./custom.css";

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.component("HomeLanding", HomeLanding);
    app.component("Mermaid", Mermaid);
  }
};
