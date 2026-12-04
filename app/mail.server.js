// import nodemailer from "nodemailer";

// const transporter = nodemailer.createTransport({
//   service: "gmail",
//   auth: {
//     user: process.env.GMAIL_USER,
//     pass: process.env.GMAIL_APP_PASSWORD,
//   },
// });

// export default transporter;
import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);

const transporter = {
  async sendMail({ to, subject, html, text }) {
    const { data, error } = await resend.emails.send({
      from: process.env.MAIL_FROM,
      to,
      subject,
      html,
      text,
    });
    if (error) {
      console.error("Resend error:", error);
      throw new Error(error.message);
    }
    return { messageId: data.id };
  },
};

export default transporter;