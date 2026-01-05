const express = require("express");
const { body, validationResult } = require("express-validator");
const Transaction = require("../models/Transaction");
const Customer = require("../models/Customer");

const Currency = require("../models/Currency");
const Inventory = require("../models/Inventory");
const GlobalInventory = require("../models/GlobalInventory");

const router = express.Router();

const requireAuth = require("../middleware/auth");

// Create new transaction
router.post(
  "/",
  requireAuth,
  [
    body("type").isIn(["income", "expense"]),
    body("category").isIn([
      "sale_gold",
      "sale_silver",
      "sale_currency",
      "purchase_gold",
      "purchase_silver",
      "purchase_currency",
      "withdraw_currency",
      "balance_adjustment",
      "currency_exchange",
      "store_expense",
      "other_income",
      "other_expense",
    ]),
    body("description").isLength({ min: 1 }).trim(),
    body("amount").isFloat({ min: 0 }),
    body("currency").isMongoId(),
    body("date").optional().isISO8601(),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const {
        type,
        category,
        description,
        amount,
        currency,
        exchangeDetails,
        paymentDetails,
        exchangeRatesSnapshot,
        customer,
        date,
        notes,
      } = req.body;

      // Validate currency exists
      const currencyDoc = await Currency.findById(currency);
      if (!currencyDoc) {
        return res.status(400).json({ error: "Invalid currency" });
      }

      // Validate customer if provided
      if (customer) {
        const customerDoc = await Customer.findById(customer);
        if (!customerDoc) {
          return res.status(400).json({ error: "Invalid customer" });
        }
      }

      // Validate exchange details for currency exchange
      if (category === "currency_exchange") {
        if (
          !exchangeDetails ||
          !exchangeDetails.fromCurrency ||
          !exchangeDetails.toCurrency
        ) {
          return res
            .status(400)
            .json({ error: "Exchange details required for currency exchange" });
        }
      }

      const transaction = new Transaction({
        type,
        category,
        description,
        amount,
        currency,
        exchangeDetails:
          category === "currency_exchange" ? exchangeDetails : undefined,
        paymentDetails,
        exchangeRatesSnapshot,
        customer,
        createdBy: req.user.id,
        date: date ? new Date(date) : new Date(),
        notes,
      });

      await transaction.save();

      // Update currency balance
      // Handle currency sale separately (sell fromCurrency, receive toCurrency)
      if (category === 'sale_currency' && req.body.exchangeDetails) {
        const exchangeDetails = req.body.exchangeDetails;
        // Decrease fromCurrency (we sold it from our inventory)
        if (exchangeDetails.fromCurrency) {
          const fromAmount = exchangeDetails.fromAmount || amount;
          await Currency.findByIdAndUpdate(exchangeDetails.fromCurrency, {
            $inc: { balance: -fromAmount }
          });
        }
        // Increase toCurrency (we received it)
        if (exchangeDetails.toCurrency) {
          const toAmount = exchangeDetails.convertedAmount || amount;
          await Currency.findByIdAndUpdate(exchangeDetails.toCurrency, {
            $inc: { balance: toAmount }
          });
        }
      } else if (paymentDetails && (paymentDetails.paid.length > 0 || paymentDetails.change.length > 0)) {
        // Handle Paid amounts (Income to store)
        for (const payment of paymentDetails.paid) {
          await Currency.findByIdAndUpdate(payment.currency, {
            $inc: { balance: payment.amount }
          });
        }
        // Handle Change amounts (Expense from store)
        for (const change of paymentDetails.change) {
          await Currency.findByIdAndUpdate(change.currency, {
            $inc: { balance: -change.amount }
          });
        }
      } else {
        // Fallback to simple mode (Legacy)
        if (currencyDoc) {
          if (type === "income") {
            currencyDoc.balance += amount;
          } else if (type === "expense") {
            currencyDoc.balance -= amount;
          }
          await currencyDoc.save();
        }
      }

      // Check inventory availability BEFORE processing
      let goldWeightChange = 0;
      let silverWeightChange = 0;

      if (req.body.items && req.body.items.length > 0) {
        for (const item of req.body.items) {
          const inventoryItem = await Inventory.findById(item.inventoryItem);
          if (inventoryItem) {
            // Calculate weight change for GlobalInventory
            const itemWeight = (item.weight || 0) * (item.quantity || 1);
            if (item.type === 'gold') {
              goldWeightChange += itemWeight;
            } else if (item.type === 'silver') {
              silverWeightChange += itemWeight;
            }

            // Deduct weight if provided
            if (item.weight) {
              inventoryItem.weight -= item.weight;
            }
            // Deduct quantity (default to 1 if not specified, or 0 if only weight is tracked)
            // If it's a piece (quantity > 1), deduct quantity.
            // If it's bulk (quantity 1 but high weight), maybe just weight.
            // For now, let's deduct quantity if provided in transaction item, else 1.
            // But wait, if I sell 5g from a 100g bar, quantity (1) shouldn't change unless it's 0g left.

            // Logic:
            // If item has quantity > 1 (e.g. 10 rings), deduct 1 quantity.
            // If item has quantity 1 (e.g. scrap gold), don't deduct quantity unless weight becomes 0.

            if (inventoryItem.quantity > 1) {
              inventoryItem.quantity -= item.quantity || 1;
            } else if (inventoryItem.weight <= 0.01) {
              // Floating point safety
              inventoryItem.quantity = 0;
              inventoryItem.status = "sold";
            }

            if (inventoryItem.weight < 0) inventoryItem.weight = 0;
            if (inventoryItem.quantity < 0) inventoryItem.quantity = 0;

            await inventoryItem.save();
          }
        }
      }

      // Check inventory availability BEFORE updating (for sales only)
      if (category === 'sale_gold' && goldWeightChange > 0) {
        const goldInventory = await GlobalInventory.findOne({ type: 'gold' });
        const availableGold = goldInventory?.totalWeight || 0;
        if (availableGold < goldWeightChange) {
          return res.status(400).json({ 
            error: `المخزون المتوفر من الذهب غير كافٍ. المتوفر: ${availableGold.toFixed(2)} جرام، المطلوب: ${goldWeightChange.toFixed(2)} جرام` 
          });
        }
      }

      if (category === 'sale_silver' && silverWeightChange > 0) {
        const silverInventory = await GlobalInventory.findOne({ type: 'silver' });
        const availableSilver = silverInventory?.totalWeight || 0;
        if (availableSilver < silverWeightChange) {
          return res.status(400).json({ 
            error: `المخزون المتوفر من الفضة غير كافٍ. المتوفر: ${availableSilver.toFixed(2)} جرام، المطلوب: ${silverWeightChange.toFixed(2)} جرام` 
          });
        }
      }

      // Check currency balance for withdrawals and currency sales
      if (category === 'withdraw_currency' || category === 'sale_currency') {
        // For sale_currency, check the fromCurrency balance
        if (category === 'sale_currency' && req.body.exchangeDetails?.fromCurrency) {
          const fromCurrency = await Currency.findById(req.body.exchangeDetails.fromCurrency);
          if (fromCurrency) {
            const fromAmount = req.body.exchangeDetails.fromAmount || amount;
            if (fromCurrency.balance < fromAmount) {
              return res.status(400).json({ 
                error: `الرصيد المتوفر غير كافٍ. المتوفر: ${fromCurrency.balance.toFixed(2)} ${fromCurrency.symbol}، المطلوب: ${fromAmount.toFixed(2)} ${fromCurrency.symbol}` 
              });
            }
          }
        } else {
          // For withdraw_currency, check the transaction currency balance
          const currentBalance = currencyDoc.balance || 0;
          if (currentBalance < amount) {
            return res.status(400).json({ 
              error: `الرصيد المتوفر غير كافٍ. المتوفر: ${currentBalance.toFixed(2)} ${currencyDoc.symbol}، المطلوب: ${amount.toFixed(2)} ${currencyDoc.symbol}` 
            });
          }
        }
      }

      // Update GlobalInventory based on transaction category
      if (category === 'sale_gold' || category === 'purchase_gold') {
        // For sale: decrease, for purchase: increase
        const weightChange = category === 'sale_gold' ? -goldWeightChange : goldWeightChange;
        if (weightChange !== 0) {
          await GlobalInventory.findOneAndUpdate(
            { type: 'gold' },
            { 
              $inc: { totalWeight: weightChange },
              $set: { lastUpdated: new Date() }
            },
            { 
              upsert: true,
              new: true
            }
          );
        }
      }

      if (category === 'sale_silver' || category === 'purchase_silver') {
        // For sale: decrease, for purchase: increase
        const weightChange = category === 'sale_silver' ? -silverWeightChange : silverWeightChange;
        if (weightChange !== 0) {
          await GlobalInventory.findOneAndUpdate(
            { type: 'silver' },
            { 
              $inc: { totalWeight: weightChange },
              $set: { lastUpdated: new Date() }
            },
            { 
              upsert: true,
              new: true
            }
          );
        }
      }

      // Update customer debt if applicable
      if (customer && (type === "income" || type === "expense")) {
        const customerDoc = await Customer.findById(customer);
        if (customerDoc) {
          customerDoc.debtTransactions.push({
            transaction: transaction._id,
            amount,
            type: type === "income" ? "payment" : "debt",
            description,
            date: transaction.date,
          });
          customerDoc.calculateTotalDebt();
          await customerDoc.save();
        }
      }

      await transaction.populate(["currency", "customer", "createdBy"]);

      res.status(201).json({
        message: "Transaction created successfully",
        transaction,
      });
    } catch (error) {
      console.error("Create transaction error:", error);
      res.status(500).json({ error: "Server error" });
    }
  }
);

// Get all transactions with filtering
router.get("/", requireAuth, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      type,
      category,
      currency,
      customer,
      startDate,
      endDate,
      sortBy = "date",
      sortOrder = "desc",
    } = req.query;

    const query = {};

    // Add filters
    if (type) query.type = type;
    if (category) query.category = category;
    if (currency) query.currency = currency;
    if (customer) query.customer = customer;

    // Date range filter
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) query.date.$lte = new Date(endDate);
    }

    const sort = {};
    sort[sortBy] = sortOrder === "desc" ? -1 : 1;

    const transactions = await Transaction.find(query)
      .populate("currency")
      .populate("customer", "name phone")
      .populate("createdBy", "username")
      .sort(sort)
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await Transaction.countDocuments(query);

    res.json({
      transactions,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get transactions error:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Get single transaction
router.get("/:id", requireAuth, async (req, res) => {
  try {
    const transaction = await Transaction.findById(req.params.id)
      .populate("currency")
      .populate("customer")
      .populate("createdBy", "username")
      .populate("exchangeDetails.fromCurrency")
      .populate("exchangeDetails.toCurrency");

    if (!transaction) {
      return res.status(404).json({ error: "Transaction not found" });
    }

    res.json({ transaction });
  } catch (error) {
    console.error("Get transaction error:", error);
    res.status(500).json({ error: "Server error" });
  }
});

// Update transaction
router.put(
  "/:id",
  requireAuth,
  [
    body("type").optional().isIn(["income", "expense"]),
    body("category")
      .optional()
      .isIn([
        "sale_gold",
        "sale_currency",
        "currency_exchange",
        "store_expense",
        "other_income",
        "other_expense",
      ]),
    body("description").optional().isLength({ min: 1 }).trim(),
    body("amount").optional().isFloat({ min: 0 }),
    body("currency").optional().isMongoId(),
    body("date").optional().isISO8601(),
    body("status").optional().isIn(["completed", "pending", "cancelled"]),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const transaction = await Transaction.findById(req.params.id);
      if (!transaction) {
        return res.status(404).json({ error: "Transaction not found" });
      }

      const updateFields = [
        "type",
        "category",
        "description",
        "amount",
        "currency",
        "date",
        "notes",
        "status",
      ];
      updateFields.forEach((field) => {
        if (req.body[field] !== undefined) {
          transaction[field] = req.body[field];
        }
      });

      // Handle exchange details update
      if (req.body.exchangeDetails) {
        transaction.exchangeDetails = req.body.exchangeDetails;
      }

      await transaction.save();
      await transaction.populate(["currency", "customer", "createdBy"]);

      res.json({
        message: "Transaction updated successfully",
        transaction,
      });
    } catch (error) {
      console.error("Update transaction error:", error);
      res.status(500).json({ error: "Server error" });
    }
  }
);

// Delete transaction
router.delete("/:id", requireAuth, async (req, res) => {
  try {
    const transaction = await Transaction.findById(req.params.id);
    if (!transaction) {
      return res.status(404).json({ error: "Transaction not found" });
    }

    // Remove from customer debt transactions if applicable
    if (transaction.customer) {
      await Customer.updateOne(
        { _id: transaction.customer },
        { $pull: { debtTransactions: { transaction: transaction._id } } }
      );
    }

    await Transaction.findByIdAndDelete(req.params.id);

    res.json({ message: "Transaction deleted successfully" });
  } catch (error) {
    console.error("Delete transaction error:", error);
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;
