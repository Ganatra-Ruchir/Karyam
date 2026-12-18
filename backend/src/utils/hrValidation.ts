import Joi from 'joi';

export const documentUploadSchema = Joi.object({
  teamMemberId: Joi.string().required(),
  documentType: Joi.string().valid('id_proof', 'certificate', 'contract', 'offer_letter', 'separation', 'other').required(),
  documentName: Joi.string().min(3).max(100).required(),
  documentNumber: Joi.string().max(50).optional(),
  expiryDate: Joi.date().optional(),
  notes: Joi.string().max(500).optional()
});

export const policyAcknowledgmentSchema = Joi.object({
  teamMemberId: Joi.string().required(),
  policyName: Joi.string().min(3).max(100).required(),
  policyVersion: Joi.string().required(),
  policyContent: Joi.string().min(10).required(),
  signature: Joi.string().min(2).max(100).optional()
});

// '' clears a field, so a partly filled form saves; masked values ("••••1234")
// sent back unchanged are stripped by the client before submission.
const optionalText = (max: number) => Joi.string().trim().max(max).allow('', null).optional();

export const statutoryComplianceSchema = Joi.object({
  pfNumber: optionalText(50),
  pfJoinDate: Joi.date().allow('', null).optional(),
  pfNominee: optionalText(100),
  pfApplicable: Joi.boolean().optional(),
  esiNumber: optionalText(50),
  esiJoinDate: Joi.date().allow('', null).optional(),
  esiNominee: optionalText(100),
  esiApplicable: Joi.boolean().optional(),
  panNumber: Joi.string().trim().uppercase().pattern(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/).allow('', null).optional()
    .messages({ 'string.pattern.base': 'PAN must look like ABCDE1234F' }),
  aadharNumber: Joi.string().trim().pattern(/^[0-9]{12}$/).allow('', null).optional()
    .messages({ 'string.pattern.base': 'Aadhaar must be 12 digits' }),
  uanNumber: Joi.string().trim().pattern(/^[0-9]{12}$/).allow('', null).optional()
    .messages({ 'string.pattern.base': 'UAN must be 12 digits' }),
  ptApplicable: Joi.boolean().optional(),
  ptState: optionalText(50),
  taxRegime: Joi.string().valid('old', 'new').optional(),
  bankName: optionalText(120),
  bankAccountNumber: Joi.string().trim().pattern(/^[0-9]{6,20}$/).allow('', null).optional()
    .messages({ 'string.pattern.base': 'Bank account number must be 6 to 20 digits' }),
  bankIfsc: Joi.string().trim().uppercase().pattern(/^[A-Z]{4}0[A-Z0-9]{6}$/).allow('', null).optional()
    .messages({ 'string.pattern.base': 'IFSC must look like ABCD0123456' }),
});

export const retentionPolicySchema = Joi.object({
  teamMemberId: Joi.string().required(),
  dataType: Joi.string().valid('personal', 'financial', 'documents', 'attendance', 'performance').required(),
  retentionPeriodDays: Joi.number().min(1).max(10950).required(),
  gdprConsent: Joi.boolean().required()
});
