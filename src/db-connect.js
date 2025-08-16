const mongoose = require('mongoose');
const dotenv = require('dotenv');
dotenv.config();
const dbConnect = mongoose.connect(process.env.MONGO_URI);
// dbConnect.then(() => {
//     console.log('Connected to MongoDB');
// })
// .catch((error) => {
//     console.error('Error connecting to MongoDB:', error);
// });

module.exports = dbConnect;