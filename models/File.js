import mongoose from "mongoose";

const fileSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    linkToken: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    originalName: {
      type: String,
      required: true,
    },
    storedName: {
      type: String,
      required: true,
    },
    storagePath: {
      type: String,
      required: true,
    },
    mimeType: {
      type: String,
    },
    size: {
      type: Number, // bytes
      required: true,
    },
    downloaded: {
      type: Boolean,
      default: false,
    },
    downloadCount: {
      type: Number,
      default: 0,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    deleted: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true } // adds createdAt (uploadedAt) & updatedAt
);

const MongooseFile =
  mongoose.models.File || mongoose.model("File", fileSchema);

// In-memory fallback store used when MongoDB is offline (data lost on container restart)
const memoryStore = new Map();
let memoryIdCounter = 1;

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

function matchesQuery(doc, query = {}) {
  return Object.entries(query).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof Date)) {
      if ("$lt" in value) return doc[key] < value.$lt;
      if ("$lte" in value) return doc[key] <= value.$lte;
      if ("$gt" in value) return doc[key] > value.$gt;
      if ("$gte" in value) return doc[key] >= value.$gte;
      if ("$ne" in value) return doc[key] !== value.$ne;
    }
    return doc[key] === value;
  });
}

function wrapDoc(data) {
  const doc = {
    ...data,
    save: async function () {
      this.updatedAt = new Date();
      memoryStore.set(this._id, {
        _id: this._id,
        code: this.code,
        linkToken: this.linkToken,
        originalName: this.originalName,
        storedName: this.storedName,
        storagePath: this.storagePath,
        mimeType: this.mimeType,
        size: this.size,
        downloaded: this.downloaded,
        downloadCount: this.downloadCount,
        expiresAt: this.expiresAt,
        deleted: this.deleted,
        createdAt: this.createdAt,
        updatedAt: this.updatedAt,
      });
      return this;
    },
  };
  return doc;
}

const FileModel = {
  async exists(query) {
    if (isDbConnected()) return MongooseFile.exists(query);
    for (const record of memoryStore.values()) {
      if (matchesQuery(record, query)) return { _id: record._id };
    }
    return null;
  },

  async findOne(query) {
    if (isDbConnected()) return MongooseFile.findOne(query);
    for (const record of memoryStore.values()) {
      if (matchesQuery(record, query)) return wrapDoc(record);
    }
    return null;
  },

  async find(query = {}) {
    if (isDbConnected()) return MongooseFile.find(query);
    const results = [];
    for (const record of memoryStore.values()) {
      if (matchesQuery(record, query)) results.push(wrapDoc(record));
    }
    return results;
  },

  async create(data) {
    if (isDbConnected()) return MongooseFile.create(data);
    const now = new Date();
    const record = {
      _id: String(memoryIdCounter++),
      code: data.code,
      linkToken: data.linkToken,
      originalName: data.originalName,
      storedName: data.storedName,
      storagePath: data.storagePath,
      mimeType: data.mimeType,
      size: data.size,
      downloaded: data.downloaded ?? false,
      downloadCount: data.downloadCount ?? 0,
      expiresAt: data.expiresAt,
      deleted: data.deleted ?? false,
      createdAt: now,
      updatedAt: now,
    };
    memoryStore.set(record._id, record);
    return wrapDoc(record);
  },
};

export default FileModel;
