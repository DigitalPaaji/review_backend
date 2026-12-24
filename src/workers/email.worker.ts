import { Worker } from "bullmq";
import { type EmailJobData } from "../queues/email.queue";
import { sendEmail, sendToClient } from "../helper/WelcomeEmail";
import bullRedis from "../helper/bullRedis";

const emailWorker = new Worker<EmailJobData>(
  "email-queue",
  async (job) => {
    console.log("JOB STARTED:", {
      id: job.id,
      name: job.name,
      to: job.data.to,
    });

    switch (job.name) {
      case "send-email":
        await sendEmail(job.data.to);
        console.log("USER EMAIL SENT:", job.data.to);
        break;

      case "send-email-to-client":
        await sendToClient(
          job.data.to,
          job.data.submissionData || ""
        );
        console.log("CLIENT EMAIL SENT:", job.data.to);
        break;

      default:
        throw new Error(`Unknown job: ${job.name}`);
    }
  },
  {
    connection: bullRedis,
    concurrency: 5,
  }
);

emailWorker.on("ready", () => {
  console.log("EMAIL WORKER READY");
});

emailWorker.on("completed", (job) => {
  console.log("JOB COMPLETED:", job.id, job.name);
});

emailWorker.on("failed", (job, error) => {
  console.error("JOB FAILED:", job?.id, job?.name);
  console.error(error.stack || error);
});

emailWorker.on("error", console.error);

export default emailWorker;