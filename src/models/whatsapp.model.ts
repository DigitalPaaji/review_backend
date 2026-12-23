import mongoose, { Schema } from "mongoose";

const WhatsAppSchema = new Schema(
  {
    number: {
      type: String,
      default: null,
    },
    connected: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

export default mongoose.model("WhatsApp", WhatsAppSchema);