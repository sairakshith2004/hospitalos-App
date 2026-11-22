-- Phase W5: product catalogue management through the API (medicine:catalog_manage).
-- Release 1 kept the medicine catalogue seed-only. W5 lets authorized staff add stock items and
-- medicines. The grant is narrow: INSERT only (existing catalogue rows are still never rewritten
-- or deleted by hos_app; stock_items keeps UPDATE for reorder levels and activation).
grant insert on stock_items, medicine_products, ingredients, product_ingredients to hos_app;
