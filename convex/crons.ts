import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval("forget old visits", { hours: 24 }, internal.cleanup.forget, {});
crons.interval("fill the front page diary", { hours: 24 }, internal.desks.topUpFrontPage, {});

export default crons;
