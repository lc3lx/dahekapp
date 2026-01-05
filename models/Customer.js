const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  phone: {
    type: String,
    trim: true
  },
  // Detailed Debt Tracking
  debtBreakdown: {
    gold: {
      type: Number,
      default: 0 // in grams
    },
    silver: {
      type: Number,
      default: 0 // in grams
    },
    currencies: [{
      currency: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Currency'
      },
      amount: {
        type: Number,
        default: 0
      }
    }]
  },
  // Notes
  notes: {
    type: String,
    trim: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

// Update updatedAt on save
customerSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

// Ensure virtual fields are serialized
customerSchema.set('toJSON', { virtuals: true });
customerSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('Customer', customerSchema);



