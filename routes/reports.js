const express = require('express');
const Transaction = require('../models/Transaction');
const Customer = require('../models/Customer');
const Currency = require('../models/Currency');
const GlobalInventory = require('../models/GlobalInventory');

const router = express.Router();

// Middleware to check authentication
const requireAuth = require('../middleware/auth');

// Helper function to get date range
const getDateRange = (period, date) => {
  const now = date ? new Date(date) : new Date();
  const start = new Date(now);
  const end = new Date(now);

  switch (period) {
    case 'daily':
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      break;
    case 'weekly':
      const dayOfWeek = start.getDay();
      start.setDate(start.getDate() - dayOfWeek);
      start.setHours(0, 0, 0, 0);
      end.setDate(end.getDate() + (6 - dayOfWeek));
      end.setHours(23, 59, 59, 999);
      break;
    case 'monthly':
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      end.setMonth(end.getMonth() + 1, 0);
      end.setHours(23, 59, 59, 999);
      break;
    case 'yearly':
      start.setMonth(0, 1);
      start.setHours(0, 0, 0, 0);
      end.setMonth(11, 31);
      end.setHours(23, 59, 59, 999);
      break;
    default:
      return null;
  }

  return { start, end };
};

// Get summary report
router.get('/summary/:period/:date?', requireAuth, async (req, res) => {
  try {
    const { period, date } = req.params;
    const dateRange = getDateRange(period, date);

    if (!dateRange) {
      return res.status(400).json({ error: 'Invalid period. Use: daily, weekly, monthly, yearly' });
    }

    const { start, end } = dateRange;

    // Get all transactions in the period
    const transactions = await Transaction.find({
      date: { $gte: start, $lte: end },
      status: 'completed'
    }).populate('currency', 'code name symbol exchangeRate');

    // Calculate totals
    let totalIncome = 0;
    let totalExpense = 0;
    const currencyTotals = {};
    const categoryTotals = {};

    for (const transaction of transactions) {
      const amount = transaction.amount;
      const currency = transaction.currency;

      // Convert to base currency (SYP_NEW) for total calculation
      const convertedAmount = amount * (currency.exchangeRate || 1);

      if (transaction.type === 'income') {
        totalIncome += convertedAmount;
      } else {
        totalExpense += convertedAmount;
      }

      // Currency-wise totals
      if (!currencyTotals[currency.code]) {
        currencyTotals[currency.code] = { income: 0, expense: 0, currency: currency.name };
      }
      currencyTotals[currency.code][transaction.type] += amount;

      // Category-wise totals
      if (!categoryTotals[transaction.category]) {
        categoryTotals[transaction.category] = { income: 0, expense: 0 };
      }
      categoryTotals[transaction.category][transaction.type] += convertedAmount;
    }

    const netProfit = totalIncome - totalExpense;

    res.json({
      period,
      dateRange: { start, end },
      summary: {
        totalIncome,
        totalExpense,
        netProfit,
        transactionCount: transactions.length
      },
      currencyBreakdown: currencyTotals,
      categoryBreakdown: categoryTotals
    });
  } catch (error) {
    console.error('Summary report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get detailed transactions report
router.get('/transactions/:period/:date?', requireAuth, async (req, res) => {
  try {
    const { period, date } = req.params;
    const { type, category, currency } = req.query;

    const dateRange = getDateRange(period, date);
    if (!dateRange) {
      return res.status(400).json({ error: 'Invalid period. Use: daily, weekly, monthly, yearly' });
    }

    const { start, end } = dateRange;
    const query = {
      date: { $gte: start, $lte: end },
      status: 'completed'
    };

    if (type) query.type = type;
    if (category) query.category = category;
    if (currency) query.currency = currency;

    const transactions = await Transaction.find(query)
      .populate('currency', 'code name symbol')
      .populate('customer', 'name phone')
      .populate('createdBy', 'username')
      .sort({ date: -1 });

    res.json({
      period,
      dateRange: { start, end },
      filters: { type, category, currency },
      transactions
    });
  } catch (error) {
    console.error('Transactions report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get customer debt report
router.get('/customers/debt', requireAuth, async (req, res) => {
  try {
    const { minDebt, maxDebt, status = 'active' } = req.query;

    const query = { status };

    // Filter by debt amount
    if (minDebt || maxDebt) {
      query.totalDebt = {};
      if (minDebt) query.totalDebt.$gte = parseFloat(minDebt);
      if (maxDebt) query.totalDebt.$lte = parseFloat(maxDebt);
    }

    const customers = await Customer.find(query)
      .populate('currency', 'code name symbol')
      .select('name phone email totalDebt currency creditLimit status')
      .sort({ totalDebt: -1 });

    const summary = {
      totalCustomers: customers.length,
      totalDebt: customers.reduce((sum, customer) => sum + customer.totalDebt, 0),
      customersWithDebt: customers.filter(c => c.totalDebt > 0).length,
      customersOverLimit: customers.filter(c => c.totalDebt > c.creditLimit).length
    };

    res.json({
      summary,
      customers
    });
  } catch (error) {
    console.error('Customer debt report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get currency exchange report
router.get('/currency-exchange/:period/:date?', requireAuth, async (req, res) => {
  try {
    const { period, date } = req.params;
    const dateRange = getDateRange(period, date);

    if (!dateRange) {
      return res.status(400).json({ error: 'Invalid period. Use: daily, weekly, monthly, yearly' });
    }

    const { start, end } = dateRange;

    const exchangeTransactions = await Transaction.find({
      category: 'currency_exchange',
      date: { $gte: start, $lte: end },
      status: 'completed'
    })
      .populate('exchangeDetails.fromCurrency', 'code name symbol')
      .populate('exchangeDetails.toCurrency', 'code name symbol')
      .populate('createdBy', 'username')
      .sort({ date: -1 });

    // Calculate exchange summary
    const exchangeSummary = {};
    let totalExchangeVolume = 0;

    for (const transaction of exchangeTransactions) {
      const fromCurrency = transaction.exchangeDetails.fromCurrency.code;
      const toCurrency = transaction.exchangeDetails.toCurrency.code;

      const key = `${fromCurrency}_to_${toCurrency}`;
      if (!exchangeSummary[key]) {
        exchangeSummary[key] = {
          fromCurrency: transaction.exchangeDetails.fromCurrency,
          toCurrency: transaction.exchangeDetails.toCurrency,
          totalAmount: 0,
          totalConverted: 0,
          transactionCount: 0
        };
      }

      exchangeSummary[key].totalAmount += transaction.amount;
      exchangeSummary[key].totalConverted += transaction.exchangeDetails.convertedAmount;
      exchangeSummary[key].transactionCount += 1;
      totalExchangeVolume += transaction.amount;
    }

    res.json({
      period,
      dateRange: { start, end },
      summary: {
        totalTransactions: exchangeTransactions.length,
        totalExchangeVolume,
        uniqueExchangePairs: Object.keys(exchangeSummary).length
      },
      exchangeSummary,
      transactions: exchangeTransactions
    });
  } catch (error) {
    console.error('Currency exchange report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get sales report (gold and currency sales)
router.get('/sales/:period/:date?', requireAuth, async (req, res) => {
  try {
    const { period, date } = req.params;
    const dateRange = getDateRange(period, date);

    if (!dateRange) {
      return res.status(400).json({ error: 'Invalid period. Use: daily, weekly, monthly, yearly' });
    }

    const { start, end } = dateRange;

    const salesTransactions = await Transaction.find({
      type: 'income',
      category: { $in: ['sale_gold', 'sale_silver', 'sale_currency'] },
      date: { $gte: start, $lte: end },
      status: 'completed'
    })
      .populate('currency', 'code name symbol type')
      .populate('createdBy', 'username')
      .sort({ date: -1 });

    // Calculate sales summary
    const salesByCategory = {};
    const salesByCurrency = {};
    let totalSales = 0;

    for (const transaction of salesTransactions) {
      totalSales += transaction.amount;

      // Category breakdown
      if (!salesByCategory[transaction.category]) {
        salesByCategory[transaction.category] = 0;
      }
      salesByCategory[transaction.category] += transaction.amount;

      // Currency breakdown
      if (!salesByCurrency[transaction.currency.code]) {
        salesByCurrency[transaction.currency.code] = {
          amount: 0,
          currency: transaction.currency.name,
          type: transaction.currency.type
        };
      }
      salesByCurrency[transaction.currency.code].amount += transaction.amount;
    }

    res.json({
      period,
      dateRange: { start, end },
      summary: {
        totalSales,
        transactionCount: salesTransactions.length,
        categories: Object.keys(salesByCategory).length,
        currencies: Object.keys(salesByCurrency).length
      },
      salesByCategory,
      salesByCurrency,
      transactions: salesTransactions
    });
  } catch (error) {
    console.error('Sales report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get global inventory (current state only) - MUST come before /inventory/:period
router.get('/inventory/current', requireAuth, async (req, res) => {
  try {
    const goldInventory = await GlobalInventory.findOne({ type: 'gold' });
    const silverInventory = await GlobalInventory.findOne({ type: 'silver' });
    const currencies = await Currency.find({ isActive: true }).sort({ type: 1, name: 1 });

    const currencyBalances = currencies.map(currency => ({
      code: currency.code,
      name: currency.name,
      symbol: currency.symbol,
      type: currency.type,
      balance: currency.balance,
      exchangeRate: currency.exchangeRate
    }));

    res.json({
      gold: {
        totalWeight: goldInventory?.totalWeight || 0,
        unit: 'grams',
        lastUpdated: goldInventory?.lastUpdated
      },
      silver: {
        totalWeight: silverInventory?.totalWeight || 0,
        unit: 'grams',
        lastUpdated: silverInventory?.lastUpdated
      },
      currencies: currencyBalances
    });
  } catch (error) {
    console.error('Current inventory error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get inventory report (daily/weekly/monthly/yearly)
router.get('/inventory/:period/:date?', requireAuth, async (req, res) => {
  try {
    const { period, date } = req.params;
    const dateRange = getDateRange(period, date);

    if (!dateRange) {
      return res.status(400).json({ error: 'Invalid period. Use: daily, weekly, monthly, yearly' });
    }

    const { start, end } = dateRange;

    // Get current inventory
    const goldInventory = await GlobalInventory.findOne({ type: 'gold' });
    const silverInventory = await GlobalInventory.findOne({ type: 'silver' });
    const currencies = await Currency.find({ isActive: true }).sort({ type: 1, name: 1 });

    // Get transactions that affected inventory in this period
    const inventoryTransactions = await Transaction.find({
      date: { $gte: start, $lte: end },
      status: 'completed',
      category: { 
        $in: [
          'sale_gold', 
          'sale_silver', 
          'purchase_gold', 
          'purchase_silver',
          'purchase_currency',
          'withdraw_currency'
        ] 
      }
    })
      .populate('currency', 'code name symbol')
      .populate('createdBy', 'username')
      .sort({ date: -1 });

    // Calculate changes during period
    let goldChange = 0;
    let silverChange = 0;
    const currencyChanges = {};

    for (const transaction of inventoryTransactions) {
      // Calculate gold/silver changes from items
      if (transaction.items && transaction.items.length > 0) {
        for (const item of transaction.items) {
          const itemWeight = (item.weight || 0) * (item.quantity || 1);
          
          if (item.type === 'gold') {
            if (transaction.category === 'sale_gold') {
              goldChange -= itemWeight;
            } else if (transaction.category === 'purchase_gold') {
              goldChange += itemWeight;
            }
          } else if (item.type === 'silver') {
            if (transaction.category === 'sale_silver') {
              silverChange -= itemWeight;
            } else if (transaction.category === 'purchase_silver') {
              silverChange += itemWeight;
            }
          }
        }
      }

      // Calculate currency changes
      if (transaction.category === 'purchase_currency' || transaction.category === 'withdraw_currency') {
        const currencyCode = transaction.currency?.code || transaction.currency;
        if (!currencyChanges[currencyCode]) {
          currencyChanges[currencyCode] = {
            code: currencyCode,
            name: transaction.currency?.name || currencyCode,
            symbol: transaction.currency?.symbol || '',
            change: 0
          };
        }
        if (transaction.category === 'purchase_currency') {
          currencyChanges[currencyCode].change += transaction.amount;
        } else {
          currencyChanges[currencyCode].change -= transaction.amount;
        }
      }
    }

    // Prepare currency balances
    const currencyBalances = currencies.map(currency => ({
      code: currency.code,
      name: currency.name,
      symbol: currency.symbol,
      type: currency.type,
      balance: currency.balance,
      exchangeRate: currency.exchangeRate,
      change: currencyChanges[currency.code]?.change || 0
    }));

    res.json({
      period,
      dateRange: { start, end },
      currentInventory: {
        gold: {
          totalWeight: goldInventory?.totalWeight || 0,
          unit: 'grams',
          lastUpdated: goldInventory?.lastUpdated
        },
        silver: {
          totalWeight: silverInventory?.totalWeight || 0,
          unit: 'grams',
          lastUpdated: silverInventory?.lastUpdated
        }
      },
      changes: {
        gold: goldChange,
        silver: silverChange,
        currencies: Object.values(currencyChanges)
      },
      currencyBalances,
      transactions: inventoryTransactions
    });
  } catch (error) {
    console.error('Inventory report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get comprehensive report (all-in-one)
router.get('/comprehensive/:period/:date?', requireAuth, async (req, res) => {
  try {
    const { period, date } = req.params;
    const dateRange = getDateRange(period, date);

    if (!dateRange) {
      return res.status(400).json({ error: 'Invalid period. Use: daily, weekly, monthly, yearly' });
    }

    const { start, end } = dateRange;

    // Get all transactions
    const transactions = await Transaction.find({
      date: { $gte: start, $lte: end },
      status: 'completed'
    })
      .populate('currency', 'code name symbol exchangeRate type')
      .populate('exchangeDetails.fromCurrency', 'code name symbol')
      .populate('exchangeDetails.toCurrency', 'code name symbol')
      .populate('customer', 'name phone')
      .populate('createdBy', 'username')
      .sort({ date: -1 });

    // Get inventory
    const goldInventory = await GlobalInventory.findOne({ type: 'gold' });
    const silverInventory = await GlobalInventory.findOne({ type: 'silver' });
    const currencies = await Currency.find({ isActive: true }).sort({ type: 1, name: 1 });

    // Get customers with debt
    const customersWithDebt = await Customer.find({
      $or: [
        { 'debtBreakdown.gold': { $gt: 0 } },
        { 'debtBreakdown.silver': { $gt: 0 } },
        { 'debtBreakdown.currencies.amount': { $gt: 0 } }
      ]
    })
      .populate('debtBreakdown.currencies.currency', 'code name symbol')
      .select('name phone debtBreakdown');

    // Calculate comprehensive statistics
    let totalIncome = 0;
    let totalExpense = 0;
    const currencyTotals = {};
    const categoryTotals = {};
    const typeTotals = { income: 0, expense: 0, debt_charge: 0, debt_repayment: 0 };
    const salesByType = { gold: 0, silver: 0, currency: 0 };
    const purchasesByType = { gold: 0, silver: 0, currency: 0 };
    const debtStats = { totalGold: 0, totalSilver: 0, totalCurrency: 0, customerCount: 0 };

    // Process transactions
    for (const transaction of transactions) {
      const amount = transaction.amount;
      const currency = transaction.currency;
      const convertedAmount = amount * (currency.exchangeRate || 1);

      // Type totals
      if (typeTotals[transaction.type] !== undefined) {
        typeTotals[transaction.type] += convertedAmount;
      }

      // Income/Expense totals
      if (transaction.type === 'income') {
        totalIncome += convertedAmount;
      } else if (transaction.type === 'expense') {
        totalExpense += convertedAmount;
      }

      // Currency totals
      if (!currencyTotals[currency.code]) {
        currencyTotals[currency.code] = {
          code: currency.code,
          name: currency.name,
          symbol: currency.symbol,
          type: currency.type,
          income: 0,
          expense: 0,
          debt_charge: 0,
          debt_repayment: 0,
          transactionCount: 0
        };
      }
      currencyTotals[currency.code][transaction.type] += amount;
      currencyTotals[currency.code].transactionCount += 1;

      // Category totals
      if (!categoryTotals[transaction.category]) {
        categoryTotals[transaction.category] = {
          income: 0,
          expense: 0,
          debt_charge: 0,
          debt_repayment: 0,
          transactionCount: 0
        };
      }
      categoryTotals[transaction.category][transaction.type] += convertedAmount;
      categoryTotals[transaction.category].transactionCount += 1;

      // Sales by type
      if (transaction.category === 'sale_gold') {
        salesByType.gold += convertedAmount;
      } else if (transaction.category === 'sale_silver') {
        salesByType.silver += convertedAmount;
      } else if (transaction.category === 'sale_currency') {
        // For currency sales, use the received amount (convertedAmount)
        salesByType.currency += convertedAmount;
      }

      // Purchases by type
      if (transaction.category === 'purchase_gold') {
        purchasesByType.gold += convertedAmount;
      } else if (transaction.category === 'purchase_silver') {
        purchasesByType.silver += convertedAmount;
      } else if (transaction.category === 'purchase_currency') {
        purchasesByType.currency += convertedAmount;
      }
    }

    // Calculate debt statistics
    for (const customer of customersWithDebt) {
      if (customer.debtBreakdown) {
        if (customer.debtBreakdown.gold > 0) {
          debtStats.totalGold += customer.debtBreakdown.gold;
          debtStats.customerCount += 1;
        }
        if (customer.debtBreakdown.silver > 0) {
          debtStats.totalSilver += customer.debtBreakdown.silver;
        }
        if (customer.debtBreakdown.currencies) {
          for (const curr of customer.debtBreakdown.currencies) {
            if (curr.amount > 0) {
              debtStats.totalCurrency += curr.amount;
            }
          }
        }
      }
    }

    const netProfit = totalIncome - totalExpense;
    const totalSales = salesByType.gold + salesByType.silver + salesByType.currency;
    const totalPurchases = purchasesByType.gold + purchasesByType.silver + purchasesByType.currency;

    res.json({
      period,
      dateRange: { start, end },
      summary: {
        totalIncome,
        totalExpense,
        netProfit,
        totalSales,
        totalPurchases,
        transactionCount: transactions.length,
        uniqueCurrencies: Object.keys(currencyTotals).length,
        uniqueCategories: Object.keys(categoryTotals).length
      },
      financials: {
        income: totalIncome,
        expense: totalExpense,
        profit: netProfit,
        profitMargin: totalIncome > 0 ? parseFloat(((netProfit / totalIncome) * 100).toFixed(2)) : 0
      },
      transactions: transactions.map(t => ({
        _id: t._id,
        type: t.type,
        category: t.category,
        amount: t.amount,
        description: t.description,
        date: t.date,
        currency: t.currency,
        exchangeDetails: t.exchangeDetails ? {
          fromCurrency: t.exchangeDetails.fromCurrency,
          toCurrency: t.exchangeDetails.toCurrency,
          fromAmount: t.exchangeDetails.fromAmount,
          toAmount: t.exchangeDetails.toAmount,
          exchangeRate: t.exchangeDetails.exchangeRate,
          convertedAmount: t.exchangeDetails.convertedAmount
        } : null
      })),
      sales: {
        total: totalSales,
        byType: salesByType,
        breakdown: {
          gold: salesByType.gold,
          silver: salesByType.silver,
          currency: salesByType.currency
        }
      },
      purchases: {
        total: totalPurchases,
        byType: purchasesByType,
        breakdown: {
          gold: purchasesByType.gold,
          silver: purchasesByType.silver,
          currency: purchasesByType.currency
        }
      },
      currencyBreakdown: currencyTotals,
      categoryBreakdown: categoryTotals,
      typeBreakdown: typeTotals,
      inventory: {
        gold: {
          totalWeight: goldInventory?.totalWeight || 0,
          unit: 'grams',
          lastUpdated: goldInventory?.lastUpdated
        },
        silver: {
          totalWeight: silverInventory?.totalWeight || 0,
          unit: 'grams',
          lastUpdated: silverInventory?.lastUpdated
        },
        currencies: currencies.map(c => ({
          code: c.code,
          name: c.name,
          symbol: c.symbol,
          balance: c.balance,
          exchangeRate: c.exchangeRate
        }))
      },
      debt: {
        ...debtStats,
        customers: customersWithDebt.length
      },
      transactions: transactions.slice(0, 100) // Limit to last 100 for performance
    });
  } catch (error) {
    console.error('Comprehensive report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;


