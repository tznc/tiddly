import «tree-core.def»

set_option velvet.semantics.termination "total"

prove_correct columnsForSelection by
  velvet_vcgen [columnsForSelection] with finish
