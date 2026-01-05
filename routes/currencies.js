const express = require('express');
const { body, validationResult } = require('express-validator');
const Currency = require('../models/Currency');
const requireAuth = require('../middleware/auth');

const router = express.Router();

// Get all currencies
router.get('/', async (req, res) => {
  try {
    const currencies = await Currency.find({ isActive: true })
      .sort({ type: 1, name: 1 });

    res.json({ currencies });
  } catch (error) {
    console.error('Get currencies error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get single currency
router.get('/:id', async (req, res) => {
  try {
    const currency = await Currency.findById(req.params.id);
    if (!currency) {
      return res.status(404).json({ error: 'Currency not found' });
    }

    res.json({ currency });
  } catch (error) {
    console.error('Get currency error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Create new currency
router.post('/', requireAuth, [
  body('code').isIn(['USD', 'EUR', 'SAR', 'TRY', 'JOD', 'KWD', 'AED', 'SYP_OLD', 'SYP_NEW', 'GOLD', 'SILVER']),
  body('name').isLength({ min: 1 }).trim(),
  body('symbol').isLength({ min: 1 }).trim(),
  body('type').isIn(['fiat', 'precious_metal']),
  body('exchangeRate').isFloat({ min: 0 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { code, name, symbol, type, exchangeRate, baseCurrency } = req.body;

    // Check if currency code already exists
    const existingCurrency = await Currency.findOne({ code });
    if (existingCurrency) {
      return res.status(400).json({ error: 'Currency code already exists' });
    }

    const currency = new Currency({
      code,
      name,
      symbol,
      type,
      exchangeRate,
      baseCurrency: baseCurrency || 'SYP_NEW'
    });

    await currency.save();

    res.status(201).json({
      message: 'Currency created successfully',
      currency
    });
  } catch (error) {
    console.error('Create currency error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Update currency exchange rate
router.put('/:id/exchange-rate', requireAuth, [
  body('exchangeRate').isFloat({ min: 0 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { exchangeRate } = req.body;

    const currency = await Currency.findByIdAndUpdate(
      req.params.id,
      { exchangeRate, lastUpdated: new Date() },
      { new: true, runValidators: true }
    );

    if (!currency) {
      return res.status(404).json({ error: 'Currency not found' });
    }

    res.json({
      message: 'Exchange rate updated successfully',
      currency
    });
  } catch (error) {
    console.error('Update exchange rate error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Update currency
router.put('/:id', requireAuth, [
  body('name').optional().isLength({ min: 1 }).trim(),
  body('symbol').optional().isLength({ min: 1 }).trim(),
  body('exchangeRate').optional().isFloat({ min: 0 }),
  body('isActive').optional().isBoolean()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const currency = await Currency.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );

    if (!currency) {
      return res.status(404).json({ error: 'Currency not found' });
    }

    res.json({
      message: 'Currency updated successfully',
      currency
    });
  } catch (error) {
    console.error('Update currency error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Delete currency (soft delete by setting isActive to false)
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const currency = await Currency.findByIdAndUpdate(
      req.params.id,
      { isActive: false },
      { new: true }
    );

    if (!currency) {
      return res.status(404).json({ error: 'Currency not found' });
    }

    res.json({
      message: 'Currency deactivated successfully',
      currency
    });
  } catch (error) {
    console.error('Delete currency error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Adjust currency balance manually
router.post('/:id/adjust-balance', requireAuth, [
  body('amount').isFloat({ min: 0 }),
  body('adjustmentType').isIn(['add', 'withdraw']),
  body('description').optional().isLength({ min: 1 }).trim(),
  body('notes').optional().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { amount, adjustmentType, description, notes } = req.body;
    const currencyId = req.params.id;

    // Find currency
    const currency = await Currency.findById(currencyId);
    if (!currency) {
      return res.status(404).json({ error: 'Currency not found' });
    }

    // Check if sufficient balance for withdrawal
    if (adjustmentType === 'withdraw' && currency.balance < amount) {
      return res.status(400).json({ 
        error: `الرصيد المتوفر غير كافٍ. المتوفر: ${currency.balance.toFixed(2)} ${currency.symbol}، المطلوب: ${amount.toFixed(2)} ${currency.symbol}`,
        currentBalance: currency.balance,
        requestedAmount: amount
      });
    }

    // Calculate new balance
    const balanceChange = adjustmentType === 'add' ? amount : -amount;
    const newBalance = currency.balance + balanceChange;

    // Update currency balance
    currency.balance = newBalance;
    currency.lastUpdated = new Date();
    await currency.save();

    // Create transaction automatically
    const Transaction = require('../models/Transaction');
    const transactionType = adjustmentType === 'add' ? 'income' : 'expense';
    const transactionCategory = adjustmentType === 'add' 
      ? 'purchase_currency' 
      : 'withdraw_currency';
    const transactionDescription = description || 
      (adjustmentType === 'add' 
        ? `إضافة رصيد ${currency.name}` 
        : `سحب رصيد ${currency.name}`);

    const transaction = new Transaction({
      type: transactionType,
      category: transactionCategory,
      description: transactionDescription,
      amount: amount,
      currency: currencyId,
      createdBy: req.user.id,
      date: new Date(),
      notes: notes || `تعديل يدوي للرصيد - ${adjustmentType === 'add' ? 'إضافة' : 'سحب'}`,
      status: 'completed'
    });

    await transaction.save();

    res.json({
      message: `Balance ${adjustmentType === 'add' ? 'added' : 'withdrawn'} successfully`,
      currency: {
        ...currency.toObject(),
        balance: newBalance
      },
      transaction: transaction,
      balanceChange: balanceChange
    });
  } catch (error) {
    console.error('Adjust balance error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Initialize default currencies
router.post('/initialize-defaults', requireAuth, async (req, res) => {
  try {
    const defaultCurrencies = [
      { code: 'USD', name: 'US Dollar', symbol: '$', type: 'fiat', exchangeRate: 12500 },
      { code: 'EUR', name: 'Euro', symbol: '€', type: 'fiat', exchangeRate: 13500 },
      { code: 'SAR', name: 'Saudi Riyal', symbol: '﷼', type: 'fiat', exchangeRate: 3330 },
      { code: 'TRY', name: 'Turkish Lira', symbol: '₺', type: 'fiat', exchangeRate: 380 },
      { code: 'JOD', name: 'Jordanian Dinar', symbol: 'JD', type: 'fiat', exchangeRate: 17600 },
      { code: 'KWD', name: 'Kuwaiti Dinar', symbol: 'KD', type: 'fiat', exchangeRate: 40800 },
      { code: 'AED', name: 'UAE Dirham', symbol: 'AED', type: 'fiat', exchangeRate: 3400 },
      { code: 'SYP_NEW', name: 'Syrian Pound (New)', symbol: 'LS', type: 'fiat', exchangeRate: 1 },
      { code: 'SYP_OLD', name: 'Syrian Pound (Old)', symbol: 'LS', type: 'fiat', exchangeRate: 1 },
      { code: 'GOLD', name: 'Gold (per gram)', symbol: 'g', type: 'precious_metal', exchangeRate: 60 },
      { code: 'SILVER', name: 'Silver (per gram)', symbol: 'g', type: 'precious_metal', exchangeRate: 0.7 }
    ];

    const createdCurrencies = [];

    for (const currencyData of defaultCurrencies) {
      const existing = await Currency.findOne({ code: currencyData.code });
      if (!existing) {
        const currency = new Currency(currencyData);
        await currency.save();
        createdCurrencies.push(currency);
      }
    }

    res.json({
      message: 'Default currencies initialized successfully',
      currencies: createdCurrencies
    });
  } catch (error) {
    console.error('Initialize currencies error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;


