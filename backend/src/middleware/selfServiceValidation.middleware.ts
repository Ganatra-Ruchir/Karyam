import { Request, Response, NextFunction } from 'express';
import Joi from 'joi';

export const validatePersonalInfoUpdate = (req: Request, res: Response, next: NextFunction) => {
  const schema = Joi.object({
    updateType: Joi.string().valid('address', 'contact', 'emergency', 'bank', 'other').required(),
    currentData: Joi.any().required(),
    proposedData: Joi.any().required(),
    reason: Joi.string().min(10).max(500).required(),
    teamMember: Joi.string().optional()
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ 
      success: false,
      message: error.details[0].message 
    });
  }
  next();
};

export const validateReimbursement = (req: Request, res: Response, next: NextFunction) => {
  // `totalAmount`/`dateOfReimbursement` are the form's field names; `amount`/`date`
  // are accepted so existing clients keep working. The controller reads either and
  // is what converts the amount to integer paise.
  const schema = Joi.object({
    category: Joi.string().valid('travel', 'medical', 'food', 'equipment', 'other').required(),
    totalAmount: Joi.number().min(0.01).max(1000000),
    amount: Joi.number().min(0.01).max(1000000),
    dateOfReimbursement: Joi.date().iso(),
    date: Joi.date().iso(),
    description: Joi.string().min(10).max(500).required(),
    title: Joi.string().trim().min(1).max(200).required(),
    role: Joi.string().trim().min(1).max(120).required(),
    purpose: Joi.string().trim().min(1).max(2000).required(),
    projectName: Joi.string().trim().min(1).max(200).required(),
    paidTo: Joi.string().trim().min(1).max(200).required(),
    billAvailable: Joi.boolean().required(),
    teamMember: Joi.string().optional()
  })
    .or('totalAmount', 'amount')
    .or('dateOfReimbursement', 'date')
    .options({ allowUnknown: true });

  const { error } = schema.validate(req.body, { convert: true });
  if (error) {
    return res.status(400).json({ 
      success: false,
      message: error.details[0].message 
    });
  }
  next();
};

export const validateCertificateRequest = (req: Request, res: Response, next: NextFunction) => {
  const schema = Joi.object({
    type: Joi.string().valid('experience', 'salary', 'service', 'noc', 'other').required(),
    purpose: Joi.string().min(10).max(500).required(),
    addressedTo: Joi.string().max(200).optional().allow(''),
    teamMember: Joi.string().optional()
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ 
      success: false,
      message: error.details[0].message 
    });
  }
  next();
};

export const validateStatusUpdate = (req: Request, res: Response, next: NextFunction) => {
  const schema = Joi.object({
    status: Joi.string().valid('pending', 'approved', 'rejected', 'paid', 'issued', 'cancelled').required(),
    rejectionReason: Joi.string().min(10).max(500).when('status', {
      is: 'rejected',
      then: Joi.required(),
      otherwise: Joi.optional()
    }),
    certificateUrl: Joi.string().uri().optional(),
    comments: Joi.string().max(500).optional(),
    // Reimbursements only: which stage of the two-stage chain is being actioned.
    // The chain is sequential, so this is only a guard against acting on a stale
    // view; omitted means "the stage that is due".
    stage: Joi.string().valid('management', 'finance').optional(),
    // Reimbursements only: bank/UTR reference recorded when marking paid.
    paymentReference: Joi.string().trim().max(200).allow('').optional()
  });

  const { error } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ 
      success: false,
      message: error.details[0].message 
    });
  }
  next();
};
