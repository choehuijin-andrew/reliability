# 신뢰성 분석 방법론: Meeker & Escobar (JMP 구현 기반)

## 1. 개요

이 문서는 JMP 신뢰성 분석(Life Distribution 등)의 기반이 되는 **William Q. Meeker**와 **Luis A. Escobar**의 저서 *"Statistical Methods for Reliability Data"* (1998)의 핵심 방법론을 정리한 것입니다. Python으로 신뢰성 분석 도구를 구현할 때 JMP와 동일한 결과를 산출하기 위한 수학적 근거로 활용됩니다.

## 2. 최우추정법 (Maximum Likelihood Estimation, MLE)과 중도절단(Censoring)

신뢰성 데이터는 실험 중단 또는 추적 소실로 인한 **중도절단(Censoring)** 데이터를 포함하는 경우가 많습니다. Meeker & Escobar는 중도절단이 포함된 데이터의 파라미터를 추정하기 위해 다음과 같은 일반화된 우도 함수(Likelihood Function)를 사용합니다.

### 2.1 우도 함수 (Likelihood Function) 공식

가장 일반적인 **제1종 우측 중도절단(Type I Right Censoring)** (특정 시간 $T$에 실험 중단)의 경우 우도 함수 $L$은 다음과 같습니다.

$$ L(\theta) = C \times \left( \prod_{i \in F} f(t_i; \theta) \right) \times \left( \prod_{j \in C} [1 - F(t_j; \theta)] \right) $$

* $\theta$: 추정하고자 하는 분포의 파라미터 (예: Weibull의 형상 모수 $\beta$, 척도 모수 $\eta$)
* $F$: 고장 데이터 집합 (Failures)
* $C$: 중도절단 데이터 집합 (Censored)
* $f(t)$ : 확률 밀도 함수 (PDF) → 고장난 시점에서의 "밀도" 기여
* $1 - F(t)$: 생존 함수 (Survival Function, $S(t)$) → 중도절단 시점까지 "생존할 확률" 기여

**구현 시 시사점:**
단순히 `scipy.stats`의 `fit` 메서드를 사용하는 것은 중도절단 데이터를 처리하지 못하므로, 위 수식을 목적함수(Objective Function)로 하는 **커스텀 Log-Likelihood 함수**를 정의하고 `scipy.optimize` 등을 통해 이를 최대화(또는 음의 Log-Likelihood를 최소화)해야 합니다.

## 3. 신뢰구간 (Confidence Intervals) 산출 방식

JMP는 파라미터 및 관측치에 대한 신뢰구간 산출 시 **Wald** 방식과 **Likelihood Ratio (LR)** 방식을 모두 지원하지만, Meeker 교수는 **Likelihood Ratio** 방식을 강력히 권장하며 이것이 JMP의 기본(또는 고급) 설정입니다.

### 3.1 Wald 신뢰구간 (Wald Confidence Interval)

* **원리**: MLE 추정량의 점근적 정규분포(Asymptotic Normality) 전제
* **공식**: $\hat{\theta} \pm z_{1-\alpha/2} \times \widehat{se}(\hat{\theta})$
* **장점**: 계산이 빠르고 간단함.
* **단점**:
  * 표본 크기가 작을 때 부정확함.
  * 비대칭적인 분포에서 성능이 떨어짐.
  * 확률이 [0, 1] 범위를 벗어나는 모순이 발생할 수 있음.

### 3.2 우도비 신뢰구간 (Likelihood Ratio Confidence Interval)

* **원리**: 우도 함수(Likelihood Function)의 비율을 기반으로 구간 추정
* **공식**: 다음 조건을 만족하는 모든 $\theta$의 집합
    $$ -2 \ln \left( \frac{L(\theta)}{L(\hat{\theta})} \right) \le \chi^2_{(1, 1-\alpha)} $$
* **장점**:
  * **표본이 적을 때도 Wald 방식보다 훨씬 정확함 (신뢰성 데이터 특성상 매우 중요).**
  * 모수 공간의 경계(Boundary) 문제를 자연스럽게 해결함.
  * 변수 변환(Transformation)에 불변(Invariant)함.
* **JMP와의 관계**: JMP는 신뢰성 분석에서 LR 구간을 "Likelihood" 옵션으로 제공하며, 이는 Meeker & Escobar (1998, Sec 7.7)을 따릅니다.

## 4. 결론 및 구현 방향

JMP와 유사한 수준의 신뢰성 분석 도구를 만들기 위해서는 다음이 필수적입니다.

1. **Custom MLE 구현**: 중도절단(Censored) 데이터를 포함한 Log-Likelihood 함수 직접 구현.
2. **LR 신뢰구간 우선 적용**: 단순 Wald 구간 대신, 수치해석적으로 우도비 구간을 찾는 알고리즘(예: Root Finding) 적용 고려.
3. **초기값 설정**: 최적화 실패를 방지하기 위해 MRR(Median Rank Regression) 등으로 합리적인 초기 파라미터($\hat{\theta}_{start}$)를 먼저 구하는 하이브리드 접근 필요.
