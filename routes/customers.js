const express = require('express');
const { body, validationResult } = require('express-validator');
const Customer = require('../models/Customer');
const Transaction = require('../models/Transaction');

const router = express.Router();

// Middleware to check authentication (placeholder)
// Middleware to check authentication (placeholder)
const requireAuth = (req, res, next) => {
  req.user = { id: '507f1f77bcf86cd799439011' }; // Temporary valid ObjectId
  next();
};

// Get all customers
router.get('/', requireAuth, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      search,
      sortBy = 'name',
      sortOrder = 'asc'
    } = req.query;

    const query = {};

    // Search functionality
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }

    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;

    const customers = await Customer.find(query)
      .sort(sort)
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await Customer.countDocuments(query);

    res.json({
      customers,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Get customers error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get single customer with debt details
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const customer = await Customer.findById(req.params.id)
      .populate('debtBreakdown.currencies.currency', 'code name symbol')
      .populate('createdBy', 'username');

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    res.json({ customer });
  } catch (error) {
    console.error('Get customer error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Create new customer
router.post('/', requireAuth, [
  body('name').isLength({ min: 1 }).trim(),
  body('phone').optional().isMobilePhone(),
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { name, phone, notes, debtBreakdown } = req.body;

    // Check if customer with same name/phone already exists
    const existingCustomer = await Customer.findOne({
      $or: [
        { name: { $regex: `^${name}$`, $options: 'i' } },
        ...(phone ? [{ phone }] : [])
      ]
    });

    if (existingCustomer) {
      return res.status(400).json({ error: 'Customer with this name or phone already exists' });
    }

    const customer = new Customer({
      name,
      phone,
      notes,
      debtBreakdown: debtBreakdown || { gold: 0, silver: 0, currencies: [] },
      createdBy: req.user.id
    });

    await customer.save();

    // --- INITIAL DEBT INVENTORY UPDATES ---
    if (debtBreakdown) {
      // Update Gold
      if (debtBreakdown.gold > 0) {
        const GlobalInventory = require('../models/GlobalInventory');
        await GlobalInventory.findOneAndUpdate(
          { type: 'gold' },
          { $inc: { totalWeight: -Number(debtBreakdown.gold) } },
          { upsert: true }
        );
      }
      // Update Silver
      if (debtBreakdown.silver > 0) {
        const GlobalInventory = require('../models/GlobalInventory');
        await GlobalInventory.findOneAndUpdate(
          { type: 'silver' },
          { $inc: { totalWeight: -Number(debtBreakdown.silver) } },
          { upsert: true }
        );
      }
      // Update Currencies
      if (debtBreakdown.currencies && debtBreakdown.currencies.length > 0) {
        const Currency = require('../models/Currency');
        for (const curr of debtBreakdown.currencies) {
          if (curr.amount > 0) {
            await Currency.findByIdAndUpdate(
              curr.currency,
              { $inc: { balance: -Number(curr.amount) } }
            );
          }
        }
      }
    }

    await customer.populate('createdBy', 'username');
    await customer.populate('debtBreakdown.currencies.currency', 'code name symbol');

    res.status(201).json({
      message: 'Customer created successfully',
      customer
    });
  } catch (error) {
    console.error('Create customer error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Update customer
router.put('/:id', requireAuth, [
  body('name').optional().isLength({ min: 1 }).trim(),
  body('phone').optional().isMobilePhone(),
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { debtBreakdown, ...updateData } = req.body;

    const customer = await Customer.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    ).populate('debtBreakdown.currencies.currency', 'code name symbol');

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    res.json({
      message: 'Customer updated successfully',
      customer
    });
  } catch (error) {
    console.error('Update customer error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Add debt transaction to customer
router.post('/:id/debt', requireAuth, [
  body('amount').isFloat({ min: 0.01 }),
  body('type').isIn(['debt', 'payment']),
  body('assetType').isIn(['gold', 'silver', 'currency']),
  body('currencyId').optional({ nullable: true, checkFalsy: true }).isMongoId(),
  body('paymentCurrencyId').optional({ nullable: true, checkFalsy: true }).isMongoId(),
  body('exchangeRate').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0.01 }),
  body('description').optional().trim()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { amount, type, assetType, currencyId, paymentCurrencyId, exchangeRate, description } = req.body;
    const customer = await Customer.findById(req.params.id);

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    // Initialize debtBreakdown if missing
    if (!customer.debtBreakdown) {
      customer.debtBreakdown = { gold: 0, silver: 0, currencies: [] };
    }
    if (!customer.debtBreakdown.currencies) {
      customer.debtBreakdown.currencies = [];
    }

    // Calculate change (positive for debt, negative for payment)
    const change = type === 'debt' ? Number(amount) : -Number(amount);

    // Determine the actual currency used for this transaction
    let transactionCurrencyId = currencyId;
    let actualAmount = amount;

    // Handle cross-currency payment
    if (type === 'payment' && assetType === 'currency' && paymentCurrencyId && paymentCurrencyId !== currencyId) {
      if (!exchangeRate) {
        return res.status(400).json({ error: 'Exchange rate is required for cross-currency payment' });
      }
      transactionCurrencyId = paymentCurrencyId;
      actualAmount = Number(amount) * Number(exchangeRate);
    }

    // --- INVENTORY VALIDATION ---
    // Check inventory availability BEFORE processing debt
    if (type === 'debt') {
      if (assetType === 'gold') {
        const GlobalInventory = require('../models/GlobalInventory');
        const goldInventory = await GlobalInventory.findOne({ type: 'gold' });
        const availableGold = goldInventory?.totalWeight || 0;
        if (availableGold < Number(amount)) {
          return res.status(400).json({ 
            error: `المخزون المتوفر من الذهب غير كافٍ. المتوفر: ${availableGold.toFixed(2)} جرام، المطلوب: ${Number(amount).toFixed(2)} جرام` 
          });
        }
      } else if (assetType === 'silver') {
        const GlobalInventory = require('../models/GlobalInventory');
        const silverInventory = await GlobalInventory.findOne({ type: 'silver' });
        const availableSilver = silverInventory?.totalWeight || 0;
        if (availableSilver < Number(amount)) {
          return res.status(400).json({ 
            error: `المخزون المتوفر من الفضة غير كافٍ. المتوفر: ${availableSilver.toFixed(2)} جرام، المطلوب: ${Number(amount).toFixed(2)} جرام` 
          });
        }
      } else if (assetType === 'currency') {
        const Currency = require('../models/Currency');
        const currencyDoc = await Currency.findById(currencyId);
        if (!currencyDoc) {
          return res.status(400).json({ error: 'العملة غير موجودة' });
        }
        const currentBalance = currencyDoc.balance || 0;
        if (currentBalance < Number(amount)) {
          return res.status(400).json({ 
            error: `الرصيد المتوفر غير كافٍ. المتوفر: ${currentBalance.toFixed(2)} ${currencyDoc.symbol}، المطلوب: ${Number(amount).toFixed(2)} ${currencyDoc.symbol}` 
          });
        }
      }
    }

    // --- INVENTORY UPDATES ---
    // If debt (customer takes from us), inventory decreases
    // If payment (customer gives to us), inventory increases
    const inventoryChange = type === 'debt' ? -Number(amount) : Number(amount);
    const actualInventoryChange = type === 'debt' ? -Number(actualAmount) : Number(actualAmount);

    if (assetType === 'gold') {
      customer.debtBreakdown.gold = Math.max(0, (customer.debtBreakdown.gold || 0) + change);
      // Update Global Gold Inventory
      const GlobalInventory = require('../models/GlobalInventory');
      await GlobalInventory.findOneAndUpdate(
        { type: 'gold' },
        { $inc: { totalWeight: inventoryChange } },
        { upsert: true, new: true }
      );
    } else if (assetType === 'silver') {
      customer.debtBreakdown.silver = Math.max(0, (customer.debtBreakdown.silver || 0) + change);
      // Update Global Silver Inventory
      const GlobalInventory = require('../models/GlobalInventory');
      await GlobalInventory.findOneAndUpdate(
        { type: 'silver' },
        { $inc: { totalWeight: inventoryChange } },
        { upsert: true, new: true }
      );
    } else if (assetType === 'currency') {
      if (!currencyId) {
        return res.status(400).json({ error: 'Currency ID is required for currency debt' });
      }

      const currencyIndex = customer.debtBreakdown.currencies.findIndex(
        c => c.currency.toString() === currencyId
      );

      if (currencyIndex > -1) {
        customer.debtBreakdown.currencies[currencyIndex].amount += change;
        // Remove currency entry if amount becomes 0 or negative
        if (customer.debtBreakdown.currencies[currencyIndex].amount <= 0) {
          customer.debtBreakdown.currencies.splice(currencyIndex, 1);
        }
      } else {
        // Only add if it's a debt (positive amount) or payment that creates negative (shouldn't happen)
        if (change > 0) {
          customer.debtBreakdown.currencies.push({
            currency: currencyId,
            amount: change
          });
        }
      }

      // Update Currency Balance
      // If it's a cross-currency payment, we update the payment currency balance
      const Currency = require('../models/Currency');
      await Currency.findByIdAndUpdate(
        transactionCurrencyId,
        { $inc: { balance: actualInventoryChange } }
      );
    }

    await customer.save();
    await customer.populate('debtBreakdown.currencies.currency', 'code name symbol');

    // Create Transaction record for history
    // For gold/silver, we need to find GOLD or SILVER currency
    // transactionCurrencyId is already defined above, just update it for gold/silver
    if (assetType === 'gold' || assetType === 'silver') {
      const Currency = require('../models/Currency');
      const metalCurrency = await Currency.findOne({ 
        code: assetType === 'gold' ? 'GOLD' : 'SILVER' 
      });
      if (metalCurrency) {
        transactionCurrencyId = metalCurrency._id;
      } else {
        // Fallback to SYP_NEW if GOLD/SILVER currency doesn't exist
        const baseCurrency = await Currency.findOne({ code: 'SYP_NEW' });
        if (baseCurrency) {
          transactionCurrencyId = baseCurrency._id;
        } else {
          // If no currency found at all, return error
          return res.status(400).json({ 
            error: `لم يتم العثور على عملة ${assetType === 'gold' ? 'GOLD' : 'SILVER'} أو SYP_NEW. يرجى التأكد من تهيئة العملات.` 
          });
        }
      }
    }

    // Ensure transactionCurrencyId is set for currency type
    if (assetType === 'currency' && !transactionCurrencyId) {
      return res.status(400).json({ error: 'معرف العملة مطلوب' });
    }

    // Final check: transactionCurrencyId must be set
    if (!transactionCurrencyId) {
      return res.status(400).json({ error: 'خطأ في تحديد العملة للمعاملة' });
    }

    const transactionData = {
      type: type === 'debt' ? 'debt_charge' : 'debt_repayment',
      category: type === 'debt' ? 'debt_increase' : 'debt_payment',
      description: description || `${type === 'debt' ? 'إضافة دين' : 'سداد دين'} - ${customer.name}`,
      amount: Math.abs(change),
      currency: transactionCurrencyId, // Always set a currency (GOLD/SILVER for metals, or the actual currency)
      customer: customer._id,
      createdBy: req.user.id,
      date: new Date(),
      notes: assetType === 'gold' ? `ذهب: ${Math.abs(change)} جرام` :
        assetType === 'silver' ? `فضة: ${Math.abs(change)} جرام` : 
        (description || null),
      status: 'completed'
    };

    // Add payment details for cross-currency payments
    if (type === 'payment' && paymentCurrencyId && paymentCurrencyId !== currencyId && exchangeRate) {
      transactionData.paymentDetails = {
        paid: [{
          amount: actualAmount,
          currency: paymentCurrencyId,
          exchangeRate: Number(exchangeRate)
        }]
      };
    }

    // Create transaction for all asset types (gold, silver, currency)
    try {
      await Transaction.create(transactionData);
    } catch (transactionError) {
      console.error('Transaction creation error:', transactionError);
      // If transaction creation fails, we should still return success for debt update
      // but log the error. However, if it's a validation error, we should return it.
      if (transactionError.name === 'ValidationError') {
        return res.status(400).json({ 
          error: `خطأ في إنشاء المعاملة: ${transactionError.message}` 
        });
      }
      // For other errors, log but don't fail the debt update
      console.error('Transaction creation failed but debt was updated:', transactionError);
    }

    res.json({
      message: 'Debt updated successfully',
      customer
    });
  } catch (error) {
    console.error('Add debt error:', error);
    console.error('Error details:', {
      message: error.message,
      stack: error.stack,
      name: error.name
    });
    // Return more detailed error message
    const errorMessage = error.message || 'Server error';
    let userFriendlyMessage = 'خطأ في الخادم. يرجى المحاولة مرة أخرى.';
    
    if (errorMessage.includes('validation') || errorMessage.includes('ValidationError')) {
      userFriendlyMessage = `خطأ في البيانات: ${errorMessage}`;
    } else if (errorMessage.includes('Cast') || errorMessage.includes('ObjectId')) {
      userFriendlyMessage = 'خطأ في معرف البيانات. يرجى التحقق من صحة البيانات.';
    } else if (errorMessage.includes('E11000')) {
      userFriendlyMessage = 'هذه المعاملة موجودة بالفعل.';
    } else {
      userFriendlyMessage = `خطأ: ${errorMessage}`;
    }
    
    res.status(500).json({ 
      error: userFriendlyMessage,
      details: process.env.NODE_ENV === 'development' ? errorMessage : undefined
    });
  }
});

// Get customer debt history
router.get('/:id/debt-history', requireAuth, async (req, res) => {
  try {
    const debtHistory = await Transaction.find({
      customer: req.params.id,
      type: { $in: ['debt_charge', 'debt_repayment'] }
    })
      .populate('currency', 'code name symbol')
      .populate('paymentDetails.paid.currency', 'code name symbol')
      .sort({ date: -1 })
      .limit(100);

    res.json({
      customerId: req.params.id,
      debtHistory
    });
  } catch (error) {
    console.error('Get debt history error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Delete customer (hard delete since status is removed)
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const customer = await Customer.findByIdAndDelete(req.params.id);

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    res.json({
      message: 'Customer deleted successfully',
      customer
    });
  } catch (error) {
    console.error('Delete customer error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;



