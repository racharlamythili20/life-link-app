const nodemailer = require('nodemailer');
const logger = require('./logger');

const sendEmail = async (options) => {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    logger.debug(`Email sending skipped (EMAIL_USER / EMAIL_PASS not configured). Subject: ${options.subject}`);
    return null;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.EMAIL_PORT || '587'),
      secure: false,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });

    const to = options.to || options.email;
    const subject = options.subject;
    const html = options.html;
    const text = options.text || options.message;

    const mailOptions = {
      from: `"LifeLink Support 🩸" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      text,
      html,
    };

    const info = await transporter.sendMail(mailOptions);
    logger.info(`Email sent to ${to}: ${info.messageId}`);
    return info;
  } catch (error) {
    logger.error('Error sending email:', error.message);
    throw error;
  }
};

module.exports = { sendEmail };
