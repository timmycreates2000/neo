// Reference: javascript_gemini blueprint integration
import { GoogleGenAI } from "@google/genai";
import { storage } from "./storage";

let ai: GoogleGenAI | null = null;

function getAI(): GoogleGenAI {
  if (!ai) {
    const apiKey = process.env.GEMINI_API_KEY || "";
    ai = new GoogleGenAI({ apiKey });
  }
  return ai;
}

export async function handleIncomingMessage(
  messageText: string,
  customerPhone: string,
  customerName: string
): Promise<string | null> {
  try {
    const config = await storage.getBusinessConfig();
    if (!config || !config.geminiApiKey) {
      console.log("No configuration found");
      return null;
    }

    // Use user's API key
    const userAI = new GoogleGenAI({ apiKey: config.geminiApiKey });

    // Get products for context
    const products = await storage.getProducts();
    const productList = products
      .map(
        (p) =>
          `- ${p.name}: ${p.description || "No description"} - $${p.price} (Stock: ${p.stock || 0})`
      )
      .join("\n");

    // Build system prompt
    const systemPrompt = `${config.aiInstructions}

Business Information:
- Business Name: ${config.businessName}
- Business Description: ${config.businessDescription}

Available Products:
${productList || "No products available"}

${config.bankDetails ? `Payment Information:\n${config.bankDetails}` : ""}

Instructions:
1. Be helpful and professional
2. Provide accurate product information
3. When a customer wants to purchase, provide the bank details and ask them to confirm payment
4. When customer says "confirm" or "confirmed" or "I have made payment", extract the product name and price from the conversation and respond with exactly: "SALE_CONFIRMED: [Product Name] - $[Price]"
5. Always stay in character as a business assistant`;

    const response = await userAI.models.generateContent({
      model: "gemini-2.5-flash",
      config: {
        systemInstruction: systemPrompt,
      },
      contents: `Customer: ${customerName} (${customerPhone})\nMessage: ${messageText}`,
    });

    const aiResponse = response.text || "";

    // Check if this is a sale confirmation
    if (aiResponse.includes("SALE_CONFIRMED:")) {
      const match = aiResponse.match(/SALE_CONFIRMED:\s*(.+?)\s*-\s*\$(\d+\.?\d*)/);
      if (match) {
        const itemName = match[1].trim();
        const price = parseFloat(match[2]);

        await storage.createSale({
          customerPhone,
          customerName,
          itemName,
          price,
          quantity: 1,
          totalAmount: price,
          paymentConfirmed: true,
          adminConfirmed: false,
        });

        return `Thank you for confirming your payment! Your order for ${itemName} has been recorded. Our team will verify and process it shortly. You'll receive a confirmation once approved.`;
      }
    }

    return aiResponse;
  } catch (error) {
    console.error("Error in AI assistant:", error);
    return "I apologize, but I'm having trouble processing your request right now. Please try again later.";
  }
}
