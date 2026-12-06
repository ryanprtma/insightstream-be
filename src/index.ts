import { env } from "./config/env";
import { buildContainer } from "./composition/container";

const app = buildContainer();

app.listen(env.port, () => {
  console.log(`InsightStream backend listening on port ${env.port}`);
});
