const mongoose = require('mongoose');

const msgSchema = new mongoose.Schema({
    fromUserId:{
        type: mongoose.Schema.Types.ObjectId,
        ref:'User',
        required:true
    },
    toUserId:{
        type: mongoose.Schema.Types.ObjectId,
        ref:'User',
        required:true
    },
    encryptedContent: {
      type: String,
      required: true,
    },
    nonce: {
      type: String,
      required: false,
    },
    authTag: {
      type: String,
      required: false,
    },
    messageType: {
      type: String,
      enum: ['text', 'system', 'key_exchange'],
      default: 'text',
    },
    isDelivered: {
      type: Boolean,
      default: false,
      index: true,
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
}, { timestamps: true });

msgSchema.index({ toUserId: 1, isDelivered: 1, isRead: 1 }); // unread queries
msgSchema.index({ fromUserId: 1, toUserId: 1, createdAt: 1 }); // chat history

const Msg = mongoose.model('Msg', msgSchema);
module.exports = Msg;