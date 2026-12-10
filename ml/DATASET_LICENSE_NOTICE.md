# Dataset Source, Citation, and License Notice

## Dataset Identification
- **Dataset Name**: CodeXGLUE — Defect Detection (Devign)
- **Hugging Face Dataset ID**: `google/code_x_glue_cc_defect_detection`
- **Original Benchmark**: CodeXGLUE (`Code-Code / Defect-detection`), derived from the Devign dataset (Zhou et al., NeurIPS 2019).
- **Language Scope**: C programming language functions (`func` + binary `target` where `0 = Secure`, `1 = Insecure`).

## Official Citations
Please cite both the original Devign paper and CodeXGLUE benchmark when referencing this data or trained baseline:

1. **Devign**:
   > Yaqin Zhou, Shangqing Liu, Jingkai Siow, Xiaoning Du, and Yang Liu. "Devign: Effective Vulnerability Identification by Learning Comprehensive Program Semantics via Graph Neural Networks." *Advances in Neural Information Processing Systems (NeurIPS)*, 2019.
2. **CodeXGLUE**:
   > Shuai Lu, Daya Guo, Shuo Ren, Junjie Huang, Alexey Svyatkovskiy, Ambrosio Blanco, Colin Clement, Dawn Drain, Daxin Jiang, Duyu Tang, Ge Li, Lidong Zhou, Linjun Shou, Long Zhou, Michele Tufano, Ming Gong, Ming Zhou, Nan Duan, Neel Sundaresan, Shao Kun Deng, Shengyu Fu, and Shujie Liu. "CodeXGLUE: A Machine Learning Benchmark Dataset for Code Understanding and Generation." *NeurIPS Datasets and Benchmarks*, 2021.

## Licensing & Redistribution Notice (C-UDA)
- CodeXGLUE datasets are distributed under the **Computational Use of Data Agreement (C-UDA)** / original upstream dataset license terms.
- **Computational Use Restriction**: Under C-UDA, the dataset and derived artifacts are intended for **computational use and research/evaluation**.
- **Redistribution & Commercial Review**:
  - Do **not** commit or redistribute raw dataset files (`ml/data/`) in public repositories.
  - Before redistributing trained model artifacts (`ml/artifacts/`) or deploying in commercial settings, review the full C-UDA terms and upstream repository licenses (QEMU / FFmpeg / etc. functions included in Devign) to verify compliance.
