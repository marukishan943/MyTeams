import 'package:equatable/equatable.dart';

class LeadStats extends Equatable {
  final int newCount;
  final int contactedCount;
  final int proposalSentCount;
  final int sampleSentCount;
  final int disqualifiedCount;
  final int convertedCount;
  /// leads per stage key, for every stage the company uses (also its own stages)
  final Map<String, int> byStage;

  const LeadStats({
    this.newCount = 0,
    this.contactedCount = 0,
    this.proposalSentCount = 0,
    this.sampleSentCount = 0,
    this.disqualifiedCount = 0,
    this.convertedCount = 0,
    this.byStage = const {},
  });

  int countOf(String key) => byStage[key] ?? 0;

  int get total => byStage.isNotEmpty
      ? byStage.values.fold(0, (a, b) => a + b)
      : newCount +
      contactedCount +
      proposalSentCount +
      sampleSentCount +
      disqualifiedCount +
      convertedCount;

  @override
  List<Object?> get props => [
        newCount,
        contactedCount,
        proposalSentCount,
        sampleSentCount,
        disqualifiedCount,
        convertedCount,
        byStage,
      ];
}
