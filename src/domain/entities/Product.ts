export interface Product {
  id: number;
  name: string;
  category: "skincare" | "makeup" | "haircare";
  brand: string;
  price: number;
  targetAudienceId: number | null;
  stock: number;
  description: string;
}
