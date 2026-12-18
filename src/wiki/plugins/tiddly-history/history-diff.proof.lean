import «history-diff.def»

set_option velvet.semantics.termination "total"

prove_correct diffTokens by
  velvet_vcgen [diffTokens] with finish
