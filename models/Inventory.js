const mongoose = require('mongoose');

const inventorySchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  type: {
    type: String,
    enum: ['gold', 'silver', 'other'],
    required: true
  },
  karat: {
    type: Number, // e.g., 24, 21, 18. For silver/other it might be null or 0
    default: null
  },
  weight: {
    type: Number, // in grams
    required: true,
    min: 0
  },
  quantity: {
    type: Number, // number of pieces
    default: 1,
    min: 0
  },
  costPrice: {
    type: Number,
    required: true,
    min: 0
  },
  sellingPrice: {
    type: Number,
    min: 0
  },
  image: {
    type: String, // URL or path to image
    default: null
  },
  notes: {
    type: String,
    trim: true
  },
  status: {
    type: String,
    enum: ['in_stock', 'sold', 'reserved'],
    default: 'in_stock'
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
inventorySchema.pre('save', function(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('Inventory', inventorySchema);
