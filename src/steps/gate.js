import { step } from "sdk";

export default step({
  name: "gate",
  label: "Gate",
  icon: "right",
  doing: "Continuing",
  view: () => [],
  async run(ctx) {
    return ctx.pass(null);
  },
});