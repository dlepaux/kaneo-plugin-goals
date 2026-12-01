// The instance config Kaneo reads from /kaneo at startup: the plugins this
// instance loads. @kaneo/config's defineConfig only returns its argument, so
// the plain object needs no install beside the plugin.
import goals from "kaneo-plugin-goals";

export default {
  plugins: [goals()],
};
