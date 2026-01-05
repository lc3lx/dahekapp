const mongoose = require('mongoose');

// Global inventory tracking for gold and silver in grams
const globalInventorySchema = new mongoose.Schema({
    type: {
        type: String,
        enum: ['gold', 'silver'],
        required: true,
        unique: true
    },
    totalWeight: {
        type: Number, // in grams
        default: 0,
        min: 0
    },
    lastUpdated: {
        type: Date,
        default: Date.now
    }
});

// Update lastUpdated on save
globalInventorySchema.pre('save', function (next) {
    this.lastUpdated = Date.now();
    next();
});

module.exports = mongoose.model('GlobalInventory', globalInventorySchema);
