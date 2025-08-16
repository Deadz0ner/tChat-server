const mongoose = require("mongoose");

const UserSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
  },
  email: {
    type: String,
    required: [true, "Email is required"],
    trim: true,
    lowercase: true,
    unique: true,
    match: [
      /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
      "Please enter a valid email address",
    ],
  },
  password:{
    type:String,
    required:true,
    select:false
  },
  isOnline:{
    type: Boolean,
    default: false,
  }
});

const User = mongoose.model('User', UserSchema);
module.exports = User;
