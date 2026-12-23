INSERT INTO products (
  id,
  tenant_id,
  name,
  description,
  category,
  price_cents,
  stock
) VALUES
  (
    'product-alpha-jacket',
    'tenant-alpha',
    'Зимова куртка',
    'Тепла водостійка куртка для холодної погоди',
    'Одяг',
    99000,
    8
  ),
  (
    'product-alpha-raincoat',
    'tenant-alpha',
    'Легкий дощовик',
    'Легкий водостійкий одяг для дощової погоди',
    'Одяг',
    45000,
    14
  ),
  (
    'product-alpha-clean-code',
    'tenant-alpha',
    'Clean Code',
    'Книга про читабельний код і практики розробки',
    'Книги',
    120000,
    5
  ),
  (
    'product-alpha-headphones',
    'tenant-alpha',
    'Студійні навушники',
    'Закриті навушники для музики та роботи',
    'Електроніка',
    320000,
    0
  ),
  (
    'product-beta-private',
    'tenant-beta',
    'Приватний товар іншого клієнта',
    'Запис для перевірки tenant isolation',
    'Одяг',
    100,
    999
  )
ON CONFLICT (id) DO NOTHING;