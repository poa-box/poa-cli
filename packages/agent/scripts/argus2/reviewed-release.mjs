// Exact reviewed Gnosis genesis/POP candidate bindings, independently checked
// against the deployed candidate bytecode and POP release manifest. No keys or writes.
// Keep in sync with examples/argus2/argus2-static-release.json after review.
const freeze=o=>{for(const x of Object.values(o))if(x&&typeof x==='object')freeze(x);return Object.freeze(o);};
export const REVIEWED_RELEASE=freeze({
  "source": "9e152e2ab624f26ed5216eb17db37de9dcbbd21c",
  "genesisHash": "0x4f1dd23188aab3a76b463e4af801b52b1248ef073c648cbdc4c9333d3da79756",
  "localBeaconRuntimeHash": "0x5d94f687975533770bcda08a0d85c785d0992d6d162d3595fc83908bb4c27a68",
  "normalizedLocalProxyRuntimeHash": "0xe28dc8c2a1be81368808ce378405206332cc5b3c2d8fc67cc523bda9033bee05",
  "registry": {
    "proxy": "0x3744b372abc41589226313F2bB1dB3aCAa22A854",
    "proxyCodeHash": "0x3551ebd5371d1f0a26fd134d9dfc50a88ff9fd035f1d90baa1fe22589d3dd323",
    "beaconCodeHash": "0x622db85ee8921a9cb5b87a696140dca7674514aa05ebe8944caccd4da4a152c6",
    "root": "0x76402cE426b53F28467Aa67Dc4cE5bC2785cCFFE",
    "implementation": "0x1a723e036e9c57c7f9107afc9da31ab9ab193373",
    "runtimeHash": "0xbc3bf912f22926678f16191729c94bb72a2236c03f54910ee4e32e42d4a0b8ea",
    "legacyImplementation": "0x72b453a3a8Bc71Dc1Ebc558014c08B6485824267",
    "legacyRuntimeHash": "0x35e2d277744b702968e1090798de26bdd8aafe5b5a882f64b39a60a126b77ac4"
  },
  "modules": {
    "authority": {
      "implementation": "0xc6bf64c0261a114b7790d05dea7966ca7a229e30",
      "runtimeHash": "0xf3193223f4af26f0d1fca593d63ef436c1ceacca872c1428dfbbc539139dd493",
      "localBeaconRuntimeHash": "0x5d94f687975533770bcda08a0d85c785d0992d6d162d3595fc83908bb4c27a68"
    },
    "taskManager": {
      "implementation": "0xe697abe5e25d576d9a325c82f5d68b0f0b6cd259",
      "runtimeHash": "0xaf9400693c97a0945f3550221d9536d1d6238528e9b8b0a7d4c14fe1163f77c1",
      "localBeaconRuntimeHash": "0x5d94f687975533770bcda08a0d85c785d0992d6d162d3595fc83908bb4c27a68"
    },
    "voting": {
      "implementation": "0x0775a959ae12df7f3afce15eba7562165f13a695",
      "runtimeHash": "0x53c46115e66868280e67e2236b0ff579629f68c7c93738f4c0dceeddf8654e6d",
      "localBeaconRuntimeHash": "0xf17be69f66c44c9002013b2b8c84cbd7c60b7fdcc210cbfa4be6f2d2c1006e01"
    },
    "directVoting": {
      "implementation": "0x16736305afdd5ba953d91e7ffc0327b9e301084d",
      "runtimeHash": "0xd6d3a69dbdd8052b88a990cabf28b64af4519e87b0a4b3865a86cc34e81bef56",
      "localBeaconRuntimeHash": "0xf17be69f66c44c9002013b2b8c84cbd7c60b7fdcc210cbfa4be6f2d2c1006e01"
    },
    "executor": {
      "implementation": "0x33ec984e242da3327c2f066f459f332b3bb9aa59",
      "runtimeHash": "0x16753e8ab9a19909fa3d330ee12f40490497b08575eff81f7ce058aa6578f394",
      "localBeaconRuntimeHash": "0xf17be69f66c44c9002013b2b8c84cbd7c60b7fdcc210cbfa4be6f2d2c1006e01"
    },
    "token": {
      "implementation": "0x2296b680a447fd84452199117d32cda09245ef6f",
      "runtimeHash": "0x2b891d3ef163d0e2f74557bf5dc14ed4ef06b314d2ee78e7cafb638824466212",
      "localBeaconRuntimeHash": "0x5d94f687975533770bcda08a0d85c785d0992d6d162d3595fc83908bb4c27a68"
    }
  }
});
