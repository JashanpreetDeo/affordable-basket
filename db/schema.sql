CREATE DATABASE IF NOT EXISTS affordable_basket CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE affordable_basket;
CREATE TABLE IF NOT EXISTS products (
  id INT PRIMARY KEY, name VARCHAR(120) NOT NULL, brand VARCHAR(80) NOT NULL,
  category VARCHAR(40) NOT NULL, size VARCHAR(30) NOT NULL,
  unit VARCHAR(10) NOT NULL, units DECIMAL(8,3) NOT NULL, icon VARCHAR(16) NOT NULL
);
CREATE TABLE IF NOT EXISTS stores (
  id INT PRIMARY KEY, name VARCHAR(120) NOT NULL, color CHAR(7) NOT NULL
);
CREATE TABLE IF NOT EXISTS prices (
  product_id INT NOT NULL, store_id INT NOT NULL, cents INT UNSIGNED NOT NULL,
  source VARCHAR(100) NOT NULL, updated_at DATE NOT NULL,
  match_quality VARCHAR(40) NOT NULL,
  PRIMARY KEY (product_id, store_id),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (store_id) REFERENCES stores(id)
);
