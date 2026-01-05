const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['income', 'expense', 'debt_repayment', 'debt_charge'],
    required: true
  },
  category: {
    type: String,
    enum: ['sale_gold', 'sale_silver', 'sale_currency', 'purchase_gold', 'purchase_silver', 'purchase_currency', 'withdraw_currency', 'balance_adjustment', 'currency_exchange', 'store_expense', 'other_income', 'other_expense', 'debt_payment', 'debt_increase'],
    required: true
  },
  description: {
    type: String,
    required: true,
    trim: true
  },
  amount: {
    type: Number,
    required: true,
    min: 0
  },
  currency: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Currency',
    required: function() {
      // Currency is required except for gold/silver debt transactions
      return this.category !== 'debt_increase' && this.category !== 'debt_payment';
    }
  },
  // Detailed items for the transaction
  items: [{
    inventoryItem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Inventory'
    },
    name: {
      type: String, // Snapshot of item name or custom item
      required: true
    },
    type: {
      type: String,
      enum: ['gold', 'silver', 'other'],
      required: true
    },
    karat: Number,
    weight: Number,
    quantity: {
      type: Number,
      default: 1
    },
    price: { // Unit price
      type: Number,
      required: true
    },
    laborCost: { // Wage/Making charge
      type: Number,
      default: 0
    }
  }],
  // Payment details for multi-currency support
  paymentDetails: {
    paid: [{
      amount: { type: Number, required: true },
      currency: { type: mongoose.Schema.Types.ObjectId, ref: 'Currency', required: true },
      exchangeRate: { type: Number, required: true } // Rate at time of transaction
    }],
    change: [{
      amount: { type: Number, required: true },
      currency: { type: mongoose.Schema.Types.ObjectId, ref: 'Currency', required: true },
      exchangeRate: { type: Number, required: true }
    }]
  },
  // Snapshot of all exchange rates at the time of transaction
  exchangeRatesSnapshot: {
    type: Map,
    of: Number
  },
  // For currency exchange transactions (Legacy support or specific exchanges)
  exchangeDetails: {
    fromCurrency: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Currency'
    },
    toCurrency: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Currency'
    },
    fromAmount: {
      type: Number
    },
    toAmount: {
      type: Number
    },
    exchangeRate: {
      type: Number
    },
    convertedAmount: {
      type: Number
    }
  },
  // Reference to customer if it's a debt-related transaction
  customer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Customer'
  },
  // Reference to user who created the transaction
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  // For tracking daily reports
  date: {
    type: Date,
    default: Date.now
  },
  // Optional notes
  notes: {
    type: String,
    trim: true
  },
  // Transaction status
  status: {
    type: String,
    enum: ['completed', 'pending', 'cancelled'],
    default: 'completed'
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
transactionSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

// Index for efficient queries
transactionSchema.index({ date: 1, type: 1 });
transactionSchema.index({ customer: 1 });
transactionSchema.index({ createdBy: 1 });

module.exports = mongoose.model('Transaction', transactionSchema);


