// Mock database using JSON files for development
const fs = require('fs').promises;
const path = require('path');

class MockDatabase {
  constructor() {
    this.dataDir = path.join(__dirname, 'data');
    this.initializeDatabase();
  }

  async initializeDatabase() {
    try {
      await fs.mkdir(this.dataDir, { recursive: true });

      // Initialize data files if they don't exist
      const dataFiles = {
        users: [],
        prefectures: this.generatePrefectures(),
        municipalities: this.generateMunicipalities(),
        events: this.generateSampleEvents(),
        franchisees: [],
        bookings: [],
        payments: []
      };

      for (const [filename, defaultData] of Object.entries(dataFiles)) {
        const filePath = path.join(this.dataDir, `${filename}.json`);
        try {
          await fs.access(filePath);
        } catch {
          await fs.writeFile(filePath, JSON.stringify(defaultData, null, 2));
        }
      }
    } catch (error) {
      console.error('Database initialization error:', error);
    }
  }

  async read(table) {
    try {
      const filePath = path.join(this.dataDir, `${table}.json`);
      const data = await fs.readFile(filePath, 'utf8');
      return JSON.parse(data);
    } catch (error) {
      console.error(`Error reading ${table}:`, error);
      return [];
    }
  }

  async write(table, data) {
    try {
      const filePath = path.join(this.dataDir, `${table}.json`);
      await fs.writeFile(filePath, JSON.stringify(data, null, 2));
      return true;
    } catch (error) {
      console.error(`Error writing ${table}:`, error);
      return false;
    }
  }

  async insert(table, record) {
    const data = await this.read(table);
    const id = Date.now() + Math.floor(Math.random() * 1000);
    const newRecord = { id, ...record, createdAt: new Date().toISOString() };
    data.push(newRecord);
    await this.write(table, data);
    return newRecord;
  }

  async findOne(table, query) {
    const data = await this.read(table);
    return data.find(item => {
      return Object.keys(query).every(key => item[key] === query[key]);
    });
  }

  async findMany(table, query = {}) {
    const data = await this.read(table);
    if (Object.keys(query).length === 0) return data;

    return data.filter(item => {
      return Object.keys(query).every(key => item[key] === query[key]);
    });
  }

  async update(table, query, updates) {
    const data = await this.read(table);
    const index = data.findIndex(item => {
      return Object.keys(query).every(key => item[key] === query[key]);
    });

    if (index !== -1) {
      data[index] = { ...data[index], ...updates, updatedAt: new Date().toISOString() };
      await this.write(table, data);
      return data[index];
    }
    return null;
  }

  generatePrefectures() {
    return [
      { id: 1, name: '東京都' },
      { id: 2, name: '大阪府' },
      { id: 3, name: '愛知県' },
      { id: 4, name: '神奈川県' },
      { id: 5, name: '埼玉県' },
      { id: 6, name: '千葉県' },
      { id: 7, name: '兵庫県' },
      { id: 8, name: '北海道' },
      { id: 9, name: '福岡県' },
      { id: 10, name: '静岡県' }
    ];
  }

  generateMunicipalities() {
    const municipalities = [];
    const prefectures = this.generatePrefectures();

    prefectures.forEach(prefecture => {
      // Add 3-5 municipalities per prefecture
      const cityNames = {
        1: ['渋谷区', '新宿区', '港区', '中央区'],
        2: ['大阪市', '堺市', '豊中市', '枚方市'],
        3: ['名古屋市', '豊田市', '岡崎市', '一宮市'],
        4: ['横浜市', '川崎市', '相模原市', '藤沢市'],
        5: ['さいたま市', '川越市', '所沢市', '越谷市']
      };

      const cities = cityNames[prefecture.id] || [`${prefecture.name.slice(0, -1)}市`, `${prefecture.name.slice(0, -1)}北市`, `${prefecture.name.slice(0, -1)}南市`];

      cities.forEach((cityName, index) => {
        municipalities.push({
          id: prefecture.id * 100 + index + 1,
          prefectureId: prefecture.id,
          name: cityName,
          franchise_fee: 77000 + (Math.floor(Math.random() * 5) * 11000),
          monthly_royalty: 4400,
          available_slots: Math.floor(Math.random() * 5) + 1,
          event_count: Math.floor(Math.random() * 10)
        });
      });
    });

    return municipalities;
  }

  generateSampleEvents() {
    return [
      {
        id: 1,
        title: '朝活カフェ会 in 渋谷',
        description: '朝の時間を有効活用して新しい出会いを楽しみましょう！',
        date: '2025-10-15',
        time: '08:00',
        location: '渋谷カフェスペース',
        address: '東京都渋谷区渋谷1-1-1',
        price: 1500,
        capacity: 12,
        availableSpots: 8,
        municipalityId: 101,
        organizerId: null,
        category: 'morning',
        status: 'published'
      },
      {
        id: 2,
        title: 'ビジネス交流カフェ会',
        description: '起業家・フリーランス向けの交流会です',
        date: '2025-10-20',
        time: '14:00',
        location: '新宿ビジネスカフェ',
        address: '東京都新宿区新宿2-2-2',
        price: 2000,
        capacity: 15,
        availableSpots: 12,
        municipalityId: 102,
        organizerId: null,
        category: 'business',
        status: 'published'
      },
      {
        id: 3,
        title: '週末リラックスカフェ会',
        description: 'ゆったりとした時間を過ごしながら新しい友達を作りませんか？',
        date: '2025-10-25',
        time: '15:30',
        location: '港区おしゃれカフェ',
        address: '東京都港区六本木3-3-3',
        price: 1800,
        capacity: 10,
        availableSpots: 6,
        municipalityId: 103,
        organizerId: null,
        category: 'casual',
        status: 'published'
      }
    ];
  }
}

module.exports = new MockDatabase();