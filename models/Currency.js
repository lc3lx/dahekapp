const mongoose = require('mongoose');

const currencySchema = new mongoose.Schema({
  code: {
    type: String,
    required: true,
    unique: true,
    enum: ['USD', 'EUR', 'SAR', 'TRY', 'JOD', 'KWD', 'AED', 'SYP_OLD', 'SYP_NEW', 'GOLD', 'SILVER']
  },
  name: {
    type: String,
    required: true
  },
  symbol: {
    type: String,
    required: true
  },
  type: {
    type: String,
    enum: ['fiat', 'precious_metal'],
    required: true
  },
  isCash: {
    type: Boolean,
    default: true
  },
  exchangeRate: {
    type: Number,
    required: true,
    min: 0
  },
  baseCurrency: {
    type: String,
    default: 'SYP_NEW'
  },
  balance: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastUpdated: {
    type: Date,
    default: Date.now
  }
});

// Update lastUpdated on save
currencySchema.pre('save', function (next) {
  this.lastUpdated = Date.now();
  next();
});

module.exports = mongoose.model('Currency', currencySchema);



