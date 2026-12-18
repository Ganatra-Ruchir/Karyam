import * as nodemailer from 'nodemailer';
import { logger } from './logger';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

export const sendOrderConfirmation = async (order: any, customerEmail: string) => {
  try {
    const mailOptions = {
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: customerEmail,
      subject: `Order Confirmation - ${order.orderNumber}`,
      html: `
        <h2>Order Confirmation</h2>
        <p>Thank you for your order!</p>
        <p><strong>Order Number:</strong> ${order.orderNumber}</p>
        <p><strong>Total Amount:</strong> $${order.totalAmount.toFixed(2)}</p>
        <p><strong>Status:</strong> ${order.status}</p>
        <h3>Items:</h3>
        <ul>
          ${order.products.map((p: any) => `<li>${p.product.name} - Qty: ${p.quantity} - $${p.price.toFixed(2)}</li>`).join('')}
        </ul>
        <p>We'll send you updates as your order progresses.</p>
      `
    };
    await transporter.sendMail(mailOptions);
    logger.info(`Order confirmation sent to ${customerEmail}`);
  } catch (error) {
    logger.error('Email send error:', error);
  }
};

export const sendStatusUpdate = async (order: any, customerEmail: string, newStatus: string) => {
  try {
    const mailOptions = {
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: customerEmail,
      subject: `Order ${order.orderNumber} - Status Update`,
      html: `
        <h2>Order Status Update</h2>
        <p>Your order status has been updated.</p>
        <p><strong>Order Number:</strong> ${order.orderNumber}</p>
        <p><strong>New Status:</strong> ${newStatus}</p>
        ${order.trackingInfo ? `<p><strong>Tracking:</strong> ${order.trackingInfo.trackingNumber}</p>` : ''}
        <p>Thank you for your business!</p>
      `
    };
    await transporter.sendMail(mailOptions);
    logger.info(`Status update sent to ${customerEmail}`);
  } catch (error) {
    logger.error('Email send error:', error);
  }
};

export const sendInvoiceEmail = async (order: any, customerEmail: string, invoiceData: any) => {
  try {
    const mailOptions = {
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: customerEmail,
      subject: `Invoice ${invoiceData.invoiceNumber}`,
      html: `
        <h2>Invoice</h2>
        <p><strong>Invoice Number:</strong> ${invoiceData.invoiceNumber}</p>
        <p><strong>Order Number:</strong> ${order.orderNumber}</p>
        <p><strong>Date:</strong> ${new Date(invoiceData.date).toLocaleDateString()}</p>
        <p><strong>Total:</strong> $${invoiceData.total.toFixed(2)}</p>
        <p>Thank you for your business!</p>
      `
    };
    await transporter.sendMail(mailOptions);
    logger.info(`Invoice sent to ${customerEmail}`);
  } catch (error) {
    logger.error('Email send error:', error);
  }
};

/**
 * Deliver first-login credentials to a newly created team member.
 *
 * The temporary password is single-use in effect: the account is created with
 * `mustChangePassword`, so `login` forces a change before the session can reach
 * anything. Throws on delivery failure — the caller must know, because an
 * undelivered password means an account nobody can sign in to.
 */
export const sendWelcomeEmail = async (options: {
  to: string;
  name: string;
  tempPassword: string;
}) => {
  const loginUrl = `${process.env.FRONTEND_URL?.split(',')[0].trim() || ''}/login`;
  const mailOptions = {
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: options.to,
    subject: 'Your Karyam account is ready',
    html: `
      <h2>Welcome to Karyam, ${options.name}</h2>
      <p>An account has been created for you. Use these details to sign in for the first time:</p>
      <p><strong>Email:</strong> ${options.to}</p>
      <p><strong>Temporary password:</strong> <code>${options.tempPassword}</code></p>
      <p><a href="${loginUrl}">Sign in to Karyam</a></p>
      <p>You will be asked to choose a new password before you can continue, and to
      review and accept the company policies. This temporary password stops working
      once you set your own.</p>
      <p>If you were not expecting this email, please contact your administrator.</p>
    `
  };
  await transporter.sendMail(mailOptions);
  // Never log the password itself — the recipient address is enough to trace delivery.
  logger.info(`Welcome email sent to ${options.to}`);
};

export const sendEmail = async (options: { to: string; subject: string; html: string }) => {
  try {
    const mailOptions = {
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: options.to,
      subject: options.subject,
      html: options.html
    };
    await transporter.sendMail(mailOptions);
    logger.info(`Email sent to ${options.to}`);
  } catch (error) {
    logger.error('Email send error:', error);
    throw error;
  }
};
