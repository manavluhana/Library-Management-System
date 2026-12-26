// Library Management System (Node.js + Express + MongoDB/Mongoose)
const express = require("express");
const mongoose = require("mongoose");
const path = require("path");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public"))); // web UI

mongoose
  .connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/library_db")
  .then(() => console.log("MongoDB connected"))
  .catch((e) => console.error("DB error:", e.message));

// ---------- Schemas (referencing design) ----------
const Book = mongoose.model(
  "Book",
  new mongoose.Schema({
    title: { type: String, required: true },
    author: { type: String, required: true },
    isbn: { type: String, unique: true, required: true },
    category: { type: String, index: true },
    copies: { type: Number, default: 1, min: 0 },
    available: { type: Number, default: 1, min: 0 },
  }),
);

const Member = mongoose.model(
  "Member",
  new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, unique: true, required: true },
    rollNo: String,
  }),
);

const Issue = mongoose.model(
  "Issue",
  new mongoose.Schema({
    book: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
    member: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Member",
      required: true,
    },
    issueDate: { type: Date, default: Date.now },
    dueDate: Date,
    returnDate: Date,
    fine: { type: Number, default: 0 },
  }),
);

const FINE_PER_DAY = 10;
const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => res.status(400).json({ error: e.message }));

// ---------- Books CRUD ----------
app.post(
  "/books",
  wrap(async (req, res) => {
    const b = await Book.create({
      ...req.body,
      available: req.body.copies ?? 1,
    });
    res.status(201).json(b);
  }),
);
app.get(
  "/books",
  wrap(async (req, res) => {
    const q = {};
    if (req.query.category) q.category = req.query.category;
    if (req.query.search) q.title = { $regex: req.query.search, $options: "i" };
    res.json(await Book.find(q));
  }),
);
app.put(
  "/books/:id",
  wrap(async (req, res) =>
    res.json(
      await Book.findByIdAndUpdate(req.params.id, req.body, { new: true }),
    ),
  ),
);
app.delete(
  "/books/:id",
  wrap(async (req, res) => {
    await Book.findByIdAndDelete(req.params.id);
    res.json({ deleted: true });
  }),
);

// ---------- Members ----------
app.post(
  "/members",
  wrap(async (req, res) => res.status(201).json(await Member.create(req.body))),
);
app.get(
  "/members",
  wrap(async (req, res) => res.json(await Member.find())),
);

// ---------- Issue / Return ----------
app.post(
  "/issue",
  wrap(async (req, res) => {
    const { bookId, memberId, days = 14 } = req.body;
    const book = await Book.findOneAndUpdate(
      { _id: bookId, available: { $gt: 0 } },
      { $inc: { available: -1 } },
      { new: true },
    );
    if (!book) throw new Error("Book not available");
    const due = new Date(Date.now() + days * 86400000);
    res
      .status(201)
      .json(
        await Issue.create({ book: bookId, member: memberId, dueDate: due }),
      );
  }),
);

app.post(
  "/return/:issueId",
  wrap(async (req, res) => {
    const issue = await Issue.findById(req.params.issueId);
    if (!issue || issue.returnDate)
      throw new Error("Invalid or already returned");
    issue.returnDate = new Date();
    const lateDays = Math.max(
      0,
      Math.ceil((issue.returnDate - issue.dueDate) / 86400000),
    );
    issue.fine = lateDays * FINE_PER_DAY;
    await issue.save();
    await Book.findByIdAndUpdate(issue.book, { $inc: { available: 1 } });
    res.json(issue);
  }),
);

app.get(
  "/issues",
  wrap(async (req, res) =>
    res.json(
      await Issue.find()
        .populate("book", "title author")
        .populate("member", "name email"),
    ),
  ),
);

// ---------- Reports (Aggregation Pipeline) ----------
app.get(
  "/reports/popular-books",
  wrap(async (req, res) => {
    res.json(
      await Issue.aggregate([
        { $group: { _id: "$book", timesIssued: { $sum: 1 } } },
        { $sort: { timesIssued: -1 } },
        { $limit: 5 },
        {
          $lookup: {
            from: "books",
            localField: "_id",
            foreignField: "_id",
            as: "book",
          },
        },
        { $unwind: "$book" },
        {
          $project: {
            _id: 0,
            title: "$book.title",
            author: "$book.author",
            timesIssued: 1,
          },
        },
      ]),
    );
  }),
);

app.get(
  "/reports/fines",
  wrap(async (req, res) => {
    res.json(
      await Issue.aggregate([
        { $match: { fine: { $gt: 0 } } },
        { $group: { _id: "$member", totalFine: { $sum: "$fine" } } },
        {
          $lookup: {
            from: "members",
            localField: "_id",
            foreignField: "_id",
            as: "m",
          },
        },
        { $unwind: "$m" },
        { $project: { _id: 0, member: "$m.name", totalFine: 1 } },
        { $sort: { totalFine: -1 } },
      ]),
    );
  }),
);

app.listen(3000, () => console.log("Server on http://localhost:3000"));
